import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { normalizeEmail, resolveGreeting, runAntiSlopCheck } from '../../../shared/domain';
import type {
  CampaignType,
  EmailTonePreference,
  OptOutScope,
  ServiceTokenScope,
  WorkspaceRole,
} from '../../../shared/types';
import { requireAdminAuth } from '../auth/supabase';
import type { BackendEnvConfig } from '../config/env';
import { generateGroundedResearchAndOpening } from '../services/geminiResearch';
import { fetchSanitizedGoogleSheet } from '../services/googleSheets';
import {
  computeServerDraftHash,
  createLiveBackupSnapshot,
  isSuppressedForCampaignType,
  prepareSafeRestorePlan,
  rotateServiceTokenInDb,
} from '../services/outreachEngine';
import {
  applyImmediateSuppression,
  getMemberRoleByEmail,
  recordAuditEvent,
  requireConfiguredSupabase,
  upsertSanitizedCustomers,
} from '../services/supabaseStore';
import { fetchPublicWebsiteSafely } from '../services/websiteFetcher';

function requireWorkspaceRoles(envConfig: BackendEnvConfig, allowed: WorkspaceRole[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.adminUser?.email;
      if (!email) {
        res.status(401).json({ error: 'Unauthenticated admin request.' });
        return;
      }
      const client = requireConfiguredSupabase(envConfig);
      const member = await getMemberRoleByEmail(client, email);
      // Bootstrap escape hatch: an email in ADMIN_ALLOWLIST_EMAILS acts as OWNER before workspace_members is seeded
      const effectiveRole: WorkspaceRole | null =
        member?.role ?? (envConfig.supabase.adminAllowlistEmails.includes(email) ? 'OWNER' : null);

      if (!effectiveRole || !allowed.includes(effectiveRole)) {
        res.status(403).json({
          error: `This action requires one of these workspace roles: ${allowed.join(', ')}.`,
        });
        return;
      }
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authorization check failed.';
      res.status(msg.includes('Supabase is not configured') ? 503 : 500).json({ error: msg });
    }
  };
}

export function createAdminRoutes(envConfig: BackendEnvConfig): Router {
  const router = Router();
  router.use(requireAdminAuth(envConfig));

  /**
   * Live Mode Bootstrap: GET /api/v1/workspace/bootstrap
   * Hydrates the entire dashboard from live Supabase tables and ensures initial org members exist.
   */
  router.get('/workspace/bootstrap', async (req: Request, res: Response) => {
    try {
      const client = requireConfiguredSupabase(envConfig);
      const actorEmail = req.adminUser!.email.toLowerCase();

      // Auto-seed initial organization members (Owner + Aditya Admin) if workspace_members is empty
      const { data: existingMembers, error: membersErr } = await client
        .from('workspace_members')
        .select('*')
        .order('added_at', { ascending: true });

      if (membersErr) {
        const errCode = membersErr.code || 'UNKNOWN';
        const errMsg = membersErr.message || 'Unknown Supabase query error';
        const isMissingTable =
          errCode === '42P01' ||
          errCode === 'PGRST205' ||
          /does not exist|schema cache|relation .*workspace_members/i.test(errMsg);

        res.status(503).json({
          error: isMissingTable
            ? `Supabase tables are not visible yet (${errCode}: ${errMsg}). Run backend/supabase/migrations/0001_initial_schema.sql (and NOTIFY pgrst, 'reload schema';) in the same Supabase project configured on Render.`
            : `Supabase database query failed (${errCode}): ${errMsg}. Verify SUPABASE_SECRET_KEY and VITE_SUPABASE_URL on Render belong to the same Supabase project.`,
          details: errMsg,
          code: errCode,
          needsMigration: isMissingTable,
        });
        return;
      }

      let members = existingMembers ?? [];
      if (members.length === 0) {
        await client.from('workspace_members').upsert(
          [
            { id: 'MEM-01', name: 'Pratyoosh Bhatia', email: 'pratyooshbhatia@gmail.com', role: 'OWNER', active: true },
            { id: 'MEM-02', name: 'Aditya', email: 'aleaditya2008@gmail.com', role: 'ADMIN', active: true },
          ],
          { onConflict: 'email' }
        );
        const refreshed = await client.from('workspace_members').select('*').order('added_at', { ascending: true });
        members = refreshed.data ?? [];
      }

      const [
        settingsRes,
        sendersRes,
        tokensRes,
        customersRes,
        researchRes,
        templatesRes,
        formsRes,
        mediaRes,
        campaignsRes,
        invitationsRes,
        draftsRes,
        attemptsRes,
        suppressionsRes,
        feedbackRes,
        backlogRes,
        backupsRes,
        auditRes,
      ] = await Promise.all([
        client.from('workspace_settings').select('*').eq('id', 1).maybeSingle(),
        client.from('sender_profiles').select('*').order('created_at', { ascending: true }),
        client
          .from('service_tokens')
          .select('id, label, scope, token_prefix, status, grace_expires_at, last_used_at, created_at')
          .order('created_at', { ascending: false }),
        client.from('customers').select('*').order('updated_at', { ascending: false }),
        client.from('customer_research').select('*'),
        client.from('templates').select('*').order('updated_at', { ascending: false }),
        client.from('form_versions').select('*').eq('active', true).limit(1).maybeSingle(),
        client.from('media_assets').select('*').order('uploaded_at', { ascending: false }),
        client.from('campaigns').select('*').order('created_at', { ascending: false }),
        client.from('campaign_invitations').select('id, campaign_id, customer_id, feedback_submitted_at, created_at'),
        client.from('email_drafts').select('*').order('updated_at', { ascending: false }),
        client.from('send_attempts').select('*').order('created_at', { ascending: false }),
        client.from('suppressions').select('*').order('updated_at', { ascending: false }),
        client.from('feedback_responses').select('*').order('submitted_at', { ascending: false }),
        client.from('backlog_items').select('*').order('updated_at', { ascending: false }),
        client.from('backup_snapshots').select('*').order('created_at', { ascending: false }).limit(20),
        client.from('audit_events').select('*').order('created_at', { ascending: false }).limit(150),
      ]);

      const currentMember =
        members.find((m) => String(m.email).toLowerCase() === actorEmail) ?? members[0] ?? null;

      // Bind Supabase Auth UUID (auth_user_id) permanently on first verified login
      if (currentMember && !currentMember.auth_user_id && req.adminUser?.sub) {
        await client
          .from('workspace_members')
          .update({ auth_user_id: req.adminUser.sub, updated_at: new Date().toISOString() })
          .eq('id', currentMember.id)
          .is('auth_user_id', null);
        currentMember.auth_user_id = req.adminUser.sub;
      }

      res.json({
        ok: true,
        mode: 'live',
        authenticatedUser: req.adminUser,
        activeMemberId: currentMember?.id ?? 'MEM-01',
        tables: {
          members,
          settings: settingsRes.data ?? null,
          senderProfiles: sendersRes.data ?? [],
          serviceTokens: tokensRes.data ?? [],
          customers: customersRes.data ?? [],
          researchResults: researchRes.data ?? [],
          templates: templatesRes.data ?? [],
          formVersion: formsRes.data ?? null,
          mediaAssets: mediaRes.data ?? [],
          campaigns: campaignsRes.data ?? [],
          invitations: invitationsRes.data ?? [],
          drafts: draftsRes.data ?? [],
          sendAttempts: attemptsRes.data ?? [],
          suppressions: suppressionsRes.data ?? [],
          feedbackResponses: feedbackRes.data ?? [],
          backlogItems: backlogRes.data ?? [],
          backups: backupsRes.data ?? [],
          auditEvents: auditRes.data ?? [],
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load workspace from Supabase.';
      res.status(msg.includes('Supabase is not configured') ? 503 : 500).json({ error: msg });
    }
  });

  /**
   * Live Organization Team Management: POST /api/v1/workspace/members
   */
  router.post(
    '/workspace/members',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const email = normalizeEmail(typeof req.body?.email === 'string' ? req.body.email : null);
        const role = String(req.body?.role || 'REVIEWER') as WorkspaceRole;
        const allowedRoles: WorkspaceRole[] = ['OWNER', 'ADMIN', 'REVIEWER', 'ANALYST'];

        if (!name || !email || !allowedRoles.includes(role)) {
          res.status(400).json({ error: 'Valid name, email, and role are required.' });
          return;
        }

        const client = requireConfiguredSupabase(envConfig);
        const actor = await getMemberRoleByEmail(client, req.adminUser!.email);
        if (role === 'OWNER' && actor?.role !== 'OWNER') {
          res.status(403).json({ error: 'Only an Owner can assign the OWNER role.' });
          return;
        }

        const { data: existing } = await client
          .from('workspace_members')
          .select('id')
          .ilike('email', email)
          .maybeSingle();

        const { data, error } = existing?.id
          ? await client
              .from('workspace_members')
              .update({ name, role, active: true, updated_at: new Date().toISOString() })
              .eq('id', existing.id)
              .select('*')
              .single()
          : await client
              .from('workspace_members')
              .insert({
                id: `MEM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
                name,
                email,
                role,
                active: true,
                permission_overrides: {},
                updated_at: new Date().toISOString(),
              })
              .select('*')
              .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: actor?.role ?? 'OWNER',
          action: 'MEMBER_ADDED',
          entityType: 'workspace_member',
          entityId: String(data.id),
          details: `Added ${name} (${email}) to organization as ${role}.`,
        });

        res.status(201).json({ ok: true, member: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add member.' });
      }
    }
  );

  /**
   * Live Organization Team Update: PATCH /api/v1/workspace/members/:id
   */
  router.patch(
    '/workspace/members/:id',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const memberId = String(req.params.id || '').trim();
        const client = requireConfiguredSupabase(envConfig);
        const { data: target } = await client.from('workspace_members').select('*').eq('id', memberId).maybeSingle();
        if (!target) {
          res.status(404).json({ error: 'Workspace member not found.' });
          return;
        }

        const actor = await getMemberRoleByEmail(client, req.adminUser!.email);
        if (target.role === 'OWNER' && actor?.role !== 'OWNER') {
          res.status(403).json({ error: 'Only an Owner can modify another Owner.' });
          return;
        }

        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (typeof req.body?.role === 'string' && ['OWNER', 'ADMIN', 'REVIEWER', 'ANALYST'].includes(req.body.role)) {
          if (req.body.role === 'OWNER' && actor?.role !== 'OWNER') {
            res.status(403).json({ error: 'Only an Owner can promote a member to OWNER.' });
            return;
          }
          patch.role = req.body.role;
        }
        if (typeof req.body?.active === 'boolean') {
          patch.active = req.body.active;
        }
        if (req.body?.permissionOverrides && typeof req.body.permissionOverrides === 'object') {
          patch.permission_overrides = req.body.permissionOverrides;
        }

        const { data, error } = await client
          .from('workspace_members')
          .update(patch)
          .eq('id', memberId)
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: actor?.role ?? 'ADMIN',
          action: 'MEMBER_PERMISSIONS_UPDATED',
          entityType: 'workspace_member',
          entityId: memberId,
          details: `Updated member ${target.email} (${Object.keys(patch).join(', ')}).`,
        });

        res.json({ ok: true, member: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update member.' });
      }
    }
  );

  /**
   * Live Settings Update: PATCH /api/v1/workspace/settings
   */
  router.patch(
    '/workspace/settings',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const client = requireConfiguredSupabase(envConfig);
        const body = (req.body ?? {}) as Record<string, unknown>;
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

        if (typeof body.activeGeminiModel === 'string') patch.active_gemini_model = body.activeGeminiModel;
        if (typeof body.dailyGeminiTokenBudget === 'number') patch.daily_gemini_token_budget = body.dailyGeminiTokenBudget;
        if (typeof body.blockPaidModelFallback === 'boolean') patch.block_paid_model_fallback = body.blockPaidModelFallback;
        if (typeof body.manualFallbackEnabled === 'boolean') patch.manual_fallback_enabled = body.manualFallbackEnabled;
        if (typeof body.adminTestEmail === 'string') patch.admin_test_email = body.adminTestEmail.trim();
        if (typeof body.globalDailySendCap === 'number') patch.global_daily_send_cap = body.globalDailySendCap;
        if (typeof body.backupRetentionDays === 'number') patch.backup_retention_days = body.backupRetentionDays;

        const { data, error } = await client
          .from('workspace_settings')
          .upsert({ id: 1, ...patch }, { onConflict: 'id' })
          .select('*')
          .single();

        if (error) throw new Error(error.message);
        res.json({ ok: true, settings: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update settings.' });
      }
    }
  );

  /**
   * Live Sender Profiles: POST /api/v1/workspace/sender-profiles & /:id/default
   */
  router.post(
    '/workspace/sender-profiles',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const client = requireConfiguredSupabase(envConfig);
        const body = (req.body ?? {}) as Record<string, unknown>;
        const id = `SND-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const fromEmail = normalizeEmail(typeof body.fromEmail === 'string' ? body.fromEmail : null);
        if (!fromEmail || typeof body.label !== 'string' || !body.label.trim()) {
          res.status(400).json({ error: 'Valid profile label and fromEmail are required.' });
          return;
        }
        const { data, error } = await client
          .from('sender_profiles')
          .insert({
            id,
            label: body.label.trim(),
            display_name: typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : body.label.trim(),
            from_email: fromEmail,
            reply_to_email: normalizeEmail(typeof body.replyToEmail === 'string' ? body.replyToEmail : fromEmail) ?? fromEmail,
            signature: typeof body.signature === 'string' ? body.signature : 'Best regards,\nThe PWA Team',
            provider_type: fromEmail.endsWith('@gmail.com') ? 'personal_gmail' : 'business_mailbox',
            n8n_credential_name: typeof body.n8nCredentialName === 'string' ? body.n8nCredentialName : 'Pending n8n OAuth2 Credential',
            is_default: false,
          })
          .select('*')
          .single();
        if (error) throw new Error(error.message);
        res.status(201).json({ ok: true, senderProfile: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add sender profile.' });
      }
    }
  );

  router.post(
    '/workspace/sender-profiles/:id/default',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const client = requireConfiguredSupabase(envConfig);
        await client.from('sender_profiles').update({ is_default: false }).neq('id', id);
        const { error } = await client.from('sender_profiles').update({ is_default: true }).eq('id', id);
        if (error) throw new Error(error.message);
        res.json({ ok: true, defaultId: id });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to switch default sender.' });
      }
    }
  );

  /**
   * Live Manual Suppression & Consent-Gated Restore
   */
  router.post(
    '/workspace/suppressions',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const email = normalizeEmail(typeof req.body?.email === 'string' ? req.body.email : null);
        const scope = String(req.body?.scope || 'all') as OptOutScope;
        const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'Manual admin suppression';
        if (!email || !['feedback', 'newsletter', 'all'].includes(scope)) {
          res.status(400).json({ error: 'Valid email and scope (feedback | newsletter | all) required.' });
          return;
        }
        const client = requireConfiguredSupabase(envConfig);
        const result = await applyImmediateSuppression(client, {
          normalizedEmail: email,
          customerId: typeof req.body?.customerId === 'string' ? req.body.customerId : null,
          campaignId: typeof req.body?.campaignId === 'string' ? req.body.campaignId : null,
          scope,
          source: 'manual_admin',
          reason,
          actorEmail: req.adminUser!.email,
        });
        res.status(201).json({ ok: true, ...result });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add suppression.' });
      }
    }
  );

  router.patch(
    '/workspace/suppressions/:id/restore',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const consentNote = typeof req.body?.consentNote === 'string' ? req.body.consentNote.trim() : '';
        if (consentNote.length < 10) {
          res.status(400).json({ error: 'Documented customer consent note (at least 10 characters) is required before restoring.' });
          return;
        }
        const client = requireConfiguredSupabase(envConfig);
        const { data: existing } = await client.from('suppressions').select('*').eq('id', id).maybeSingle();
        if (!existing) {
          res.status(404).json({ error: 'Suppression record not found.' });
          return;
        }
        const nowIso = new Date().toISOString();
        const prevHistory = Array.isArray(existing.audit_history) ? existing.audit_history : [];
        const { error } = await client
          .from('suppressions')
          .update({
            active: false,
            consent_restore_note: consentNote,
            audit_history: [
              ...prevHistory,
              { at: nowIso, actor: req.adminUser!.email, action: 'Restored eligibility with documented consent', note: consentNote },
            ],
            updated_at: nowIso,
          })
          .eq('id', id);
        if (error) throw new Error(error.message);
        res.json({ ok: true, id });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to restore suppression.' });
      }
    }
  );

  /**
   * Phase 2: POST /api/v1/sheets/sync
   */
  router.post(
    '/sheets/sync',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const sheetId = process.env.GOOGLE_SHEET_SANITIZED_ID?.trim();
        const saB64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64?.trim();
        if (!sheetId || !saB64) {
          res.status(503).json({
            error:
              'Sanitized Google Sheet sync is not configured yet. Add GOOGLE_SHEET_SANITIZED_ID and GOOGLE_SERVICE_ACCOUNT_JSON_B64 in server Secrets when ready.',
          });
          return;
        }

        const range = typeof req.body?.range === 'string' ? req.body.range.trim() : 'A1:Z5000';
        const client = requireConfiguredSupabase(envConfig);
        const sheetResult = await fetchSanitizedGoogleSheet({ sheetId, range, serviceAccountB64: saB64 });
        const dbResult = await upsertSanitizedCustomers(
          client,
          sheetResult.sanitizedRows,
          sheetResult.duplicateEmailGroups
        );

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: 'ADMIN',
          action: 'SHEET_SYNC_COMPLETED',
          entityType: 'customers',
          entityId: sheetId,
          details: `Upserted ${dbResult.upserted} rows, flagged ${dbResult.markedSourceDeleted} source-deleted, ignored ${sheetResult.ignoredSensitiveColumns.length} sensitive column(s).`,
        });

        res.json({
          ok: true,
          fetchedRows: sheetResult.fetchedRows,
          upserted: dbResult.upserted,
          markedSourceDeleted: dbResult.markedSourceDeleted,
          ignoredSensitiveColumns: sheetResult.ignoredSensitiveColumns,
          duplicateEmailGroupCount: Object.keys(sheetResult.duplicateEmailGroups).length,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Google Sheet sync failed.' });
      }
    }
  );

  /**
   * Phase 3: POST /api/v1/research/run
   */
  router.post(
    '/research/run',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const websiteUrl = typeof req.body?.websiteUrl === 'string' ? req.body.websiteUrl.trim() : '';
        const customerId = typeof req.body?.customerId === 'string' ? req.body.customerId.trim() : null;
        const ownerName = typeof req.body?.ownerName === 'string' ? req.body.ownerName : null;
        const websiteTitle = typeof req.body?.websiteTitle === 'string' ? req.body.websiteTitle : null;
        const requestedModel = typeof req.body?.model === 'string' ? req.body.model : 'gemini-4-hydrogen';
        const tone = (typeof req.body?.tone === 'string' ? req.body.tone : 'calm_founder') as EmailTonePreference;

        if (!websiteUrl) {
          res.status(400).json({ error: 'websiteUrl is required.' });
          return;
        }

        const snapshot = await fetchPublicWebsiteSafely(websiteUrl);
        const research = await generateGroundedResearchAndOpening({
          snapshot,
          requestedModel,
          blockPaidModels: true,
          tone,
        });

        const greeting = resolveGreeting(
          ownerName,
          research.businessName,
          websiteTitle || snapshot.title,
          snapshot.finalUrl
        );

        if (customerId) {
          const client = requireConfiguredSupabase(envConfig);
          await client.from('customer_research').upsert(
            {
              id: `res_${customerId}`,
              customer_id: customerId,
              fetched_url: snapshot.requestedUrl,
              final_url: snapshot.finalUrl,
              http_status: snapshot.httpStatus,
              research_status: research.usedFallback ? 'FAILED' : 'RESEARCHED',
              business_name: research.businessName,
              business_type: research.businessType,
              observations: research.observations,
              confidence: research.confidence,
              model_used: research.modelUsed,
              used_fallback: research.usedFallback,
              fetched_at: snapshot.fetchedAt,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'customer_id' }
          );
        }

        res.json({
          ok: true,
          snapshot: {
            finalUrl: snapshot.finalUrl,
            httpStatus: snapshot.httpStatus,
            title: snapshot.title,
            fetchedAt: snapshot.fetchedAt,
          },
          research,
          greeting,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Website research failed.';
        const status = msg.includes('blocked') || msg.includes('Invalid') ? 400 : 502;
        res.status(status).json({ error: msg });
      }
    }
  );

  /**
   * Phase 4: POST /api/v1/drafts/:id/approve
   */
  router.post(
    '/drafts/:id/approve',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const draftId = String(req.params.id || '').trim();
        const client = requireConfiguredSupabase(envConfig);

        const { data: draft } = await client.from('email_drafts').select('*').eq('id', draftId).maybeSingle();
        if (!draft) {
          res.status(404).json({ error: 'Draft not found.' });
          return;
        }

        const [{ data: campaign }, { data: suppression }] = await Promise.all([
          client.from('campaigns').select('campaign_type, template_version_id').eq('id', draft.campaign_id).maybeSingle(),
          client
            .from('suppressions')
            .select('scope, active')
            .eq('normalized_email', String(draft.to_email).toLowerCase())
            .maybeSingle(),
        ]);

        const campaignType = (campaign?.campaign_type || 'FEEDBACK_OUTREACH') as CampaignType;
        if (suppression?.active && isSuppressedForCampaignType(String(suppression.scope), campaignType)) {
          await client.from('email_drafts').update({ status: 'BLOCKED_SUPPRESSED' }).eq('id', draftId);
          res.status(409).json({
            error: `Recipient is suppressed (${suppression.scope}); draft moved to BLOCKED_SUPPRESSED.`,
          });
          return;
        }

        const antiSlop = runAntiSlopCheck(String(draft.personalized_intro), [], [], 30, 60, false);
        if (!antiSlop.passed && req.body?.allowFallbackOverride !== true) {
          res.status(422).json({
            error: 'Draft failed Anti-Slop validation. Fix issues before approving.',
            antiSlop,
          });
          return;
        }

        const contentHash = computeServerDraftHash({
          toEmail: String(draft.to_email),
          subject: String(draft.subject),
          greeting: String(draft.greeting),
          personalizedIntro: String(draft.personalized_intro),
          renderedBody: String(draft.rendered_body),
          templateVersionId: String(campaign?.template_version_id || 'tpl_default'),
        });

        const nowIso = new Date().toISOString();
        const { error: updErr } = await client
          .from('email_drafts')
          .update({
            status: 'APPROVED',
            content_hash_sha256: contentHash,
            approved_version: draft.version,
            approved_content_hash: contentHash,
            approved_by: req.adminUser!.email,
            approved_at: nowIso,
            disapproved_reason: null,
          })
          .eq('id', draftId);

        if (updErr) throw new Error(updErr.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: 'REVIEWER',
          action: 'DRAFT_APPROVED',
          entityType: 'email_draft',
          entityId: draftId,
          details: `Approved draft v${draft.version} (sha256:${contentHash.slice(0, 12)}…).`,
        });

        res.json({ ok: true, draftId, approvedVersion: draft.version, contentHashSha256: contentHash });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Approval failed.' });
      }
    }
  );

  /**
   * Phase 4: POST /api/v1/campaigns/:id/dry-run
   */
  router.post(
    '/campaigns/:id/dry-run',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const campaignId = String(req.params.id || '').trim();
        const client = requireConfiguredSupabase(envConfig);

        const { data: campaign } = await client.from('campaigns').select('*').eq('id', campaignId).maybeSingle();
        if (!campaign) {
          res.status(404).json({ error: 'Campaign not found.' });
          return;
        }

        const [{ data: drafts }, { data: suppressions }] = await Promise.all([
          client.from('email_drafts').select('id, to_email, status, approved_content_hash, content_hash_sha256').eq('campaign_id', campaignId),
          client.from('suppressions').select('normalized_email, scope, active').eq('active', true),
        ]);

        const supMap = new Map((suppressions ?? []).map((s) => [String(s.normalized_email).toLowerCase(), String(s.scope)]));
        let approvedReady = 0;
        let blockedSuppressed = 0;
        let unapprovedOrInvalidated = 0;

        for (const d of drafts ?? []) {
          const email = String(d.to_email).toLowerCase();
          if (isSuppressedForCampaignType(supMap.get(email), campaign.campaign_type as CampaignType)) {
            blockedSuppressed++;
          } else if (d.status === 'APPROVED' && d.approved_content_hash === d.content_hash_sha256) {
            approvedReady++;
          } else {
            unapprovedOrInvalidated++;
          }
        }

        const nowIso = new Date().toISOString();
        await client
          .from('campaigns')
          .update({
            status: campaign.status === 'DRAFT' ? 'DRY_RUN_READY' : campaign.status,
            dry_run_passed_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', campaignId);

        res.json({
          ok: true,
          campaignId,
          testMode: Boolean(campaign.test_mode),
          productionSendingEnabled: envConfig.productionSendingEnabled,
          summary: {
            totalDrafts: (drafts ?? []).length,
            approvedReady,
            blockedSuppressed,
            unapprovedOrInvalidated,
          },
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Dry run failed.' });
      }
    }
  );

  /**
   * Phase 4: POST /api/v1/service-tokens/rotate
   */
  router.post(
    '/service-tokens/rotate',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const scope = String(req.body?.scope || '') as ServiceTokenScope;
        const label = typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label.trim() : `n8n ${scope}`;
        const allowedScopes: ServiceTokenScope[] = ['n8n_sync', 'n8n_send_worker', 'n8n_backup', 'n8n_v2_reply_sync'];
        if (!allowedScopes.includes(scope)) {
          res.status(400).json({ error: `Invalid scope. Allowed: ${allowedScopes.join(', ')}` });
          return;
        }
        const client = requireConfiguredSupabase(envConfig);
        const rotated = await rotateServiceTokenInDb(client, {
          scope,
          label,
          actorEmail: req.adminUser!.email,
        });
        res.status(201).json({ ok: true, ...rotated });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Token rotation failed.' });
      }
    }
  );

  /**
   * Phase 4/7: POST /api/v1/backups/create & POST /api/v1/backups/validate-restore
   */
  router.post(
    '/backups/create',
    requireWorkspaceRoles(envConfig, ['OWNER']),
    async (req: Request, res: Response) => {
      try {
        const client = requireConfiguredSupabase(envConfig);
        const backup = await createLiveBackupSnapshot(client, {
          trigger: 'manual',
          actorEmail: req.adminUser!.email,
        });
        res.status(201).json({
          ok: true,
          id: backup.id,
          checksumSha256: backup.checksumSha256,
          sizeBytes: backup.sizeBytes,
          recordCounts: backup.recordCounts,
          secretsExcluded: true,
          snapshotJson: backup.json,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Backup creation failed.' });
      }
    }
  );

  router.post(
    '/backups/validate-restore',
    requireWorkspaceRoles(envConfig, ['OWNER']),
    async (req: Request, res: Response) => {
      try {
        const backupJson = typeof req.body?.backupJson === 'string' ? req.body.backupJson : '';
        const expectedChecksumSha256 =
          typeof req.body?.expectedChecksumSha256 === 'string' ? req.body.expectedChecksumSha256 : '';
        const client = requireConfiguredSupabase(envConfig);
        const { data: activeSuppressions } = await client
          .from('suppressions')
          .select('normalized_email, scope')
          .eq('active', true);

        const plan = prepareSafeRestorePlan({
          backupJson,
          expectedChecksumSha256,
          currentActiveSuppressions: (activeSuppressions ?? []).map((s) => ({
            normalized_email: String(s.normalized_email),
            scope: String(s.scope),
          })),
        });

        if (!plan.valid) {
          res.status(400).json({ ok: false, error: plan.error });
          return;
        }
        res.json({
          ok: true,
          restoredCampaignsPaused: plan.restoredCampaignsPaused,
          preservedNewerSuppressions: plan.preservedNewerSuppressions,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Restore validation failed.' });
      }
    }
  );

  return router;
}
