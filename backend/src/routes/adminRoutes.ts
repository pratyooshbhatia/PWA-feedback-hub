import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  isSubscriptionExpired,
  normalizeEmail,
  renderEmailFromTemplate,
  resolveGreeting,
  runAntiSlopCheck,
} from '../../../shared/domain';
import type {
  CampaignType,
  EmailTonePreference,
  OptOutScope,
  ServiceTokenScope,
  TemplateVersion,
  TypographyConfig,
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
  sha256HexServer,
  upsertSanitizedCustomers,
} from '../services/supabaseStore';
import { fetchPublicWebsiteSafely } from '../services/websiteFetcher';

type RoleAwareRequest = Request & { workspaceRole?: WorkspaceRole };

function getActorRole(req: Request, fallback: WorkspaceRole = 'ADMIN'): WorkspaceRole {
  return (req as RoleAwareRequest).workspaceRole ?? fallback;
}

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
        await recordAuditEvent(client, {
          actorEmail: email,
          actorRole: effectiveRole ?? 'ANALYST',
          action: 'PERMISSION_DENIED',
          entityType: 'workspace_security',
          entityId: `${req.method} ${req.path}`,
          details: `Blocked ${req.method} ${req.path} (role=${effectiveRole ?? 'NONE'}, required=${allowed.join('|')}).`,
        });
        res.status(403).json({
          error: `This action requires one of these workspace roles: ${allowed.join(', ')}.`,
        });
        return;
      }
      (req as RoleAwareRequest).workspaceRole = effectiveRole;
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

      // Ensure baseline production configuration rows exist so FKs on campaigns/templates work immediately
      const [existingSenders, existingTemplates, existingForms] = await Promise.all([
        client.from('sender_profiles').select('id').limit(1),
        client.from('templates').select('id').limit(1),
        client.from('form_versions').select('id').eq('active', true).limit(1),
      ]);

      if (!existingSenders.data || existingSenders.data.length === 0) {
        await client.from('sender_profiles').upsert(
          {
            id: 'SND-01',
            label: 'Founder Primary',
            display_name: 'Pratyoosh Bhatia',
            from_email: 'pratyooshbhatia@gmail.com',
            reply_to_email: 'pratyooshbhatia@gmail.com',
            signature: 'Best,\nPratyoosh Bhatia\nConvert to App (PWA)',
            provider_type: 'personal_gmail',
            n8n_credential_name: 'Gmail Send-Only OAuth2',
            is_default: true,
          },
          { onConflict: 'id' }
        );
      }

      if (!existingTemplates.data || existingTemplates.data.length === 0) {
        await client.from('templates').upsert(
          [
            {
              id: 'TPL-FEEDBACK-V1',
              name: 'Founder 1-to-1 Feedback Outreach',
              campaign_type: 'FEEDBACK_OUTREACH',
              version: 1,
              subject_template: 'Quick question about your Convert to App (PWA) setup',
              fixed_body:
                '{{greeting}}\n\n{{personalized_intro}}\n\nI built Convert to App (PWA) on Wix and am collecting direct feedback from site owners so we can fix rough edges in upcoming releases. If you have 60 seconds, I would appreciate hearing what worked well or got in your way:\n\n{{feedback_url}}\n\nYou can also reply directly to this email if you prefer.\n\n{{signature}}\n\n{{opt_out_line}}',
              include_opt_out_url: true,
              typography: {
                emailFontFamily: 'system-sans',
                emailBodySizePx: 14,
                emailLineHeight: 1.55,
                formFontFamily: 'public-sans',
                formHeadingSizePx: 22,
                formBodySizePx: 14,
                writingTone: 'neutral-friendly',
                introMinWords: 30,
                introMaxWords: 60,
              },
              attachment_ids: [],
              updated_by: 'pratyooshbhatia@gmail.com',
            },
            {
              id: 'TPL-NEWSLETTER-V1',
              name: 'Feature Release Newsletter (Opt-In)',
              campaign_type: 'PRODUCT_UPDATE_NEWSLETTER',
              version: 1,
              subject_template: 'What is new in Convert to App (PWA)',
              fixed_body:
                '{{greeting}}\n\n{{personalized_intro}}\n\nWe just shipped improvements based on merchant feedback. If you want to share what we should prioritize next, reply directly or leave a note here:\n\n{{feedback_url}}\n\n{{signature}}\n\n{{opt_out_line}}',
              include_opt_out_url: true,
              typography: {
                emailFontFamily: 'system-sans',
                emailBodySizePx: 14,
                emailLineHeight: 1.55,
                formFontFamily: 'public-sans',
                formHeadingSizePx: 22,
                formBodySizePx: 14,
                writingTone: 'neutral-friendly',
                introMinWords: 30,
                introMaxWords: 60,
              },
              attachment_ids: [],
              updated_by: 'pratyooshbhatia@gmail.com',
            },
          ],
          { onConflict: 'id' }
        );
      }

      if (!existingForms.data || existingForms.data.length === 0) {
        await client.from('form_versions').upsert(
          {
            id: 'FRM-V1',
            version: 1,
            title: 'Share feedback on Convert to App (PWA)',
            intro_copy:
              'Your answers go directly to the founder so we can follow up personally and resolve any setup or app issues on your Wix site.',
            privacy_notice_text:
              'Your response is linked to your site record solely so our team can assist you directly. We never sell or share customer data.',
            privacy_policy_url: 'https://www.wix.com/app-market/pwa',
            improvement_options: [
              'Setup',
              'Installation experience',
              'Design & customization',
              'Performance',
              'Analytics',
              'Documentation & support',
            ],
            typography: {},
            active: true,
          },
          { onConflict: 'id' }
        );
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
        client.from('audit_events').select('*').order('created_at', { ascending: false }).limit(500),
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
        serverEnv: {
          productionSendingEnabled: envConfig.productionSendingEnabled,
          testModeDefault: envConfig.testModeDefault,
          geminiConfigured: envConfig.geminiConfigured,
          sanitizedSheetConfigured: envConfig.sanitizedSheetConfigured,
          n8nBridgeConfigured: envConfig.n8nBridgeConfigured,
        },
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

        const changedKeys = Object.keys(patch).filter((k) => k !== 'updated_at');
        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'WORKSPACE_SETTINGS_UPDATED',
          entityType: 'workspace_settings',
          entityId: 'workspace',
          details: `Updated workspace settings (${changedKeys.join(', ') || 'no-op'}).`,
        });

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
        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'SENDER_PROFILE_ADDED',
          entityType: 'sender_profile',
          entityId: id,
          details: `Added sender profile "${body.label.trim()}" <${fromEmail}>.`,
        });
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
        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'DEFAULT_SENDER_CHANGED',
          entityType: 'sender_profile',
          entityId: id,
          details: `Switched default outreach sender profile to ${id}.`,
        });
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
        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'SUPPRESSION_RESTORED',
          entityType: 'suppression',
          entityId: id,
          details: `Restored outreach eligibility for ${existing.normalized_email} with documented consent note.`,
        });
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

        const range = typeof req.body?.range === 'string' && req.body.range.trim() ? req.body.range.trim() : 'A1:AZ5000';
        const client = requireConfiguredSupabase(envConfig);
        const sheetResult = await fetchSanitizedGoogleSheet({ sheetId, range, serviceAccountB64: saB64 });
        const dbResult = await upsertSanitizedCustomers(
          client,
          sheetResult.sanitizedRows,
          sheetResult.duplicateEmailGroups
        );

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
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
          await recordAuditEvent(client, {
            actorEmail: req.adminUser!.email,
            actorRole: getActorRole(req),
            action: research.usedFallback ? 'WEBSITE_RESEARCH_FALLBACK' : 'WEBSITE_RESEARCH_COMPLETED',
            entityType: 'customer_research',
            entityId: customerId,
            details: `Researched ${snapshot.finalUrl} via ${research.modelUsed} (${research.observations.length} excerpt(s), confidence=${research.confidence}).`,
          });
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
        try {
          const client = requireConfiguredSupabase(envConfig);
          const customerId = typeof req.body?.customerId === 'string' ? req.body.customerId.trim() : 'unlinked';
          await recordAuditEvent(client, {
            actorEmail: req.adminUser!.email,
            actorRole: getActorRole(req),
            action: 'WEBSITE_RESEARCH_FAILED',
            entityType: 'customer_research',
            entityId: customerId || 'unlinked',
            details: `Website research failed: ${msg}`,
          });
        } catch {
          // ignore secondary audit error
        }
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

        const [{ data: campaign }, { data: suppression }, { data: researchRow }] = await Promise.all([
          client.from('campaigns').select('campaign_type, template_version_id').eq('id', draft.campaign_id).maybeSingle(),
          client
            .from('suppressions')
            .select('scope, active')
            .eq('normalized_email', String(draft.to_email).toLowerCase())
            .maybeSingle(),
          client.from('customer_research').select('observations').eq('customer_id', draft.customer_id).maybeSingle(),
        ]);

        const campaignType = (campaign?.campaign_type || 'FEEDBACK_OUTREACH') as CampaignType;
        if (suppression?.active && isSuppressedForCampaignType(String(suppression.scope), campaignType)) {
          await client.from('email_drafts').update({ status: 'BLOCKED_SUPPRESSED' }).eq('id', draftId);
          await recordAuditEvent(client, {
            actorEmail: req.adminUser!.email,
            actorRole: getActorRole(req),
            action: 'DRAFT_APPROVAL_BLOCKED_SUPPRESSED',
            entityType: 'email_draft',
            entityId: draftId,
            details: `Approval blocked because recipient is suppressed (${suppression.scope}).`,
          });
          res.status(409).json({
            error: `Recipient is suppressed (${suppression.scope}); draft moved to BLOCKED_SUPPRESSED.`,
          });
          return;
        }

        const observations = Array.isArray(researchRow?.observations)
          ? (researchRow.observations as Array<{ fact: string; sourceUrl: string; excerpt: string }>)
          : [];
        const evidenceRefs = Array.isArray(draft.evidence_refs) ? (draft.evidence_refs as number[]) : [];
        const isFallback = observations.length === 0 || evidenceRefs.length === 0;
        const antiSlop = runAntiSlopCheck(String(draft.personalized_intro), observations, evidenceRefs, 20, 65, isFallback);
        if (!antiSlop.passed && req.body?.allowFallbackOverride !== true) {
          await recordAuditEvent(client, {
            actorEmail: req.adminUser!.email,
            actorRole: getActorRole(req),
            action: 'DRAFT_APPROVAL_BLOCKED_ANTISLOP',
            entityType: 'email_draft',
            entityId: draftId,
            details: `Approval blocked by Anti-Slop guardrail: ${antiSlop.issues[0]?.message ?? 'validation failed'}.`,
          });
          res.status(422).json({
            error: `Draft failed Anti-Slop validation: ${antiSlop.issues[0]?.message ?? 'Fix issues before approving.'}`,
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
          actorRole: getActorRole(req),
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

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'CAMPAIGN_DRY_RUN',
          entityType: 'campaign',
          entityId: campaignId,
          details: `Verified campaign dry-run: ${approvedReady} approved ready, ${blockedSuppressed} suppressed, ${unapprovedOrInvalidated} pending/invalidated.`,
        });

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
          await recordAuditEvent(client, {
            actorEmail: req.adminUser!.email,
            actorRole: getActorRole(req, 'OWNER'),
            action: 'BACKUP_RESTORE_REJECTED',
            entityType: 'backup_snapshot',
            entityId: expectedChecksumSha256.slice(0, 12) || 'restore',
            details: `Backup restore validation rejected: ${plan.error}`,
          });
          res.status(400).json({ ok: false, error: plan.error });
          return;
        }
        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req, 'OWNER'),
          action: 'BACKUP_RESTORE_VALIDATED',
          entityType: 'backup_snapshot',
          entityId: expectedChecksumSha256.slice(0, 12) || 'restore',
          details: `Validated backup restore plan (${plan.restoredCampaignsPaused} campaign(s) paused, ${plan.preservedNewerSuppressions} newer suppression(s) preserved).`,
        });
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

  /**
   * POST /api/v1/customers — Add a real customer record directly into Supabase
   */
  router.post(
    '/customers',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const websiteTitle = typeof body.websiteTitle === 'string' ? body.websiteTitle.trim() : '';
        const rawUrlInput = typeof body.websiteUrl === 'string' ? body.websiteUrl.trim() : '';
        const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
        const ownerName =
          typeof body.ownerName === 'string' && body.ownerName.trim() ? body.ownerName.trim() : null;
        const subscriptionPlan =
          typeof body.subscriptionPlan === 'string' && body.subscriptionPlan.trim()
            ? body.subscriptionPlan.trim()
            : 'Starter';
        const sourceCustomerId =
          typeof body.sourceCustomerId === 'string' && body.sourceCustomerId.trim()
            ? body.sourceCustomerId.trim()
            : `WIX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        const normalized = normalizeEmail(rawEmail || null);
        if (!normalized) {
          res.status(400).json({ error: 'A valid single customer email address is required.' });
          return;
        }
        let normalizedUrl: string | null = null;
        if (rawUrlInput) {
          const candidateUrl = /^https?:\/\//i.test(rawUrlInput) ? rawUrlInput : `https://${rawUrlInput}`;
          try {
            const parsed = new URL(candidateUrl);
            if (!['http:', 'https:'].includes(parsed.protocol)) {
              res.status(400).json({ error: 'Website URL must use http:// or https://.' });
              return;
            }
            normalizedUrl = parsed.toString();
          } catch {
            res.status(400).json({ error: 'Invalid website URL format. Example: https://example.com' });
            return;
          }
        }

        const requestedPerm = String(body.permissionState || 'UNKNOWN');
        const dbPerm =
          requestedPerm === 'VERIFIED_FEEDBACK' || requestedPerm === 'VERIFIED_ALL' || requestedPerm === 'VERIFIED_ALLOWED'
            ? 'VERIFIED_ALLOWED'
            : requestedPerm === 'DENIED'
            ? 'DENIED'
            : 'UNKNOWN';

        const nowIso = new Date().toISOString();
        const id = `CUS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const client = requireConfiguredSupabase(envConfig);

        // Guard against accidental duplicate creation (same email + website URL)
        const { data: existingMatches } = await client
          .from('customers')
          .select('id, website_url')
          .eq('normalized_email', normalized);

        const normTargetUrl = (normalizedUrl || '').replace(/\/+$/, '').toLowerCase();
        const dupHit = (existingMatches ?? []).find(
          (row) => String(row.website_url || '').replace(/\/+$/, '').toLowerCase() === normTargetUrl
        );
        if (dupHit) {
          await recordAuditEvent(client, {
            actorEmail: req.adminUser!.email,
            actorRole: getActorRole(req),
            action: 'CUSTOMER_DUPLICATE_BLOCKED',
            entityType: 'customer',
            entityId: String(dupHit.id),
            details: `Prevented duplicate customer creation matching existing record ${dupHit.id}.`,
          });
          res.status(409).json({
            error: `A customer record with this email and website URL already exists (${dupHit.id}).`,
          });
          return;
        }

        const { data, error } = await client
          .from('customers')
          .insert({
            id,
            source_customer_id: sourceCustomerId,
            website_url: normalizedUrl,
            email: rawEmail,
            normalized_email: normalized,
            owner_name: ownerName,
            website_title: websiteTitle || null,
            subscription_plan: subscriptionPlan,
            pwa_live_raw: 'TRUE',
            app_installed_raw: 'TRUE',
            installation_status: 'LIVE',
            removal_status: 'ACTIVE',
            permission_state: dbPerm,
            newsletter_opt_in: Boolean(body.newsletterOptIn),
            authorization_basis: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : 'Added manually in dashboard',
            authorization_verified_by: dbPerm === 'VERIFIED_ALLOWED' ? req.adminUser!.email : null,
            authorization_verified_at: dbPerm === 'VERIFIED_ALLOWED' ? nowIso : null,
            last_synced_at: nowIso,
            updated_at: nowIso,
          })
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'CUSTOMER_ADDED',
          entityType: 'customer',
          entityId: id,
          details: `Added customer ${websiteTitle || id} (${sourceCustomerId}, permission: ${dbPerm}).`,
        });

        res.status(201).json({ ok: true, customer: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add customer.' });
      }
    }
  );

  /**
   * DELETE /api/v1/customers/:id — Delete a single customer record cleanly (preserves suppressions & feedback)
   */
  router.delete(
    '/customers/:id',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const customerId = String(req.params.id || '').trim();
        if (!customerId) {
          res.status(400).json({ error: 'Customer ID is required.' });
          return;
        }
        const client = requireConfiguredSupabase(envConfig);
        const { data: existing } = await client
          .from('customers')
          .select('id, email, website_url')
          .eq('id', customerId)
          .maybeSingle();

        if (!existing) {
          res.status(404).json({ error: 'Customer record not found.' });
          return;
        }

        const { error } = await client.from('customers').delete().eq('id', customerId);
        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'CUSTOMER_DELETED',
          entityType: 'customer',
          entityId: customerId,
          details: `Deleted customer ${customerId} (${existing.email ?? 'no email'} · ${existing.website_url ?? 'no URL'}).`,
        });

        res.json({ ok: true, deletedId: customerId });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete customer.' });
      }
    }
  );

  /**
   * POST /api/v1/customers/bulk-delete — Delete selected customer IDs in one batch
   */
  router.post(
    '/customers/bulk-delete',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
        const ids: string[] = Array.from(
          new Set<string>(rawIds.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean))
        ).slice(0, 200);

        if (ids.length === 0) {
          res.status(400).json({ error: 'Provide at least one customer ID to delete.' });
          return;
        }

        const client = requireConfiguredSupabase(envConfig);
        const { error } = await client.from('customers').delete().in('id', ids);
        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'CUSTOMERS_BULK_DELETED',
          entityType: 'customers',
          entityId: ids[0],
          details: `Deleted ${ids.length} selected customer record(s).`,
        });

        res.json({ ok: true, deletedCount: ids.length });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Bulk customer delete failed.' });
      }
    }
  );

  /**
   * POST /api/v1/customers/deduplicate — Remove duplicate customer rows sharing the same email + website URL,
   * automatically keeping the best/most complete record (researched or earliest created).
   */
  router.post(
    '/customers/deduplicate',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const client = requireConfiguredSupabase(envConfig);
        const [custRes, researchRes, feedbackRes] = await Promise.all([
          client.from('customers').select('id, normalized_email, website_url, website_title, created_at'),
          client.from('customer_research').select('customer_id, research_status'),
          client.from('feedback_responses').select('customer_id'),
        ]);
        if (custRes.error) throw new Error(custRes.error.message);

        const researchedIds = new Set(
          (researchRes.data ?? [])
            .filter((r) => r.research_status === 'RESEARCHED' || r.research_status === 'MANUAL_OVERRIDE')
            .map((r) => String(r.customer_id))
        );
        const anyResearchIds = new Set((researchRes.data ?? []).map((r) => String(r.customer_id)));
        const feedbackIds = new Set((feedbackRes.data ?? []).map((f) => String(f.customer_id)));

        const groups = new Map<string, Array<{ id: string; websiteTitle: string; createdAt: string }>>();
        for (const c of custRes.data ?? []) {
          const email = String(c.normalized_email || '').trim().toLowerCase();
          const url = String(c.website_url || '').trim().replace(/\/+$/, '').toLowerCase();
          if (!email && !url) continue;
          const key = `${email}|${url}`;
          const list = groups.get(key) ?? [];
          list.push({
            id: String(c.id),
            websiteTitle: String(c.website_title || '').trim(),
            createdAt: String(c.created_at || ''),
          });
          groups.set(key, list);
        }

        const idsToDelete: string[] = [];
        let keptGroups = 0;
        for (const list of groups.values()) {
          if (list.length <= 1) continue;
          keptGroups++;
          list.sort((a, b) => {
            const score = (item: typeof a) =>
              (feedbackIds.has(item.id) ? 100 : 0) +
              (researchedIds.has(item.id) ? 50 : anyResearchIds.has(item.id) ? 20 : 0) +
              (item.websiteTitle ? 10 : 0);
            const diff = score(b) - score(a);
            if (diff !== 0) return diff;
            return a.createdAt.localeCompare(b.createdAt);
          });
          for (let i = 1; i < list.length; i++) {
            idsToDelete.push(list[i].id);
          }
        }

        if (idsToDelete.length > 0) {
          for (let i = 0; i < idsToDelete.length; i += 100) {
            const chunk = idsToDelete.slice(i, i + 100);
            const { error } = await client.from('customers').delete().in('id', chunk);
            if (error) throw new Error(error.message);
          }
          await recordAuditEvent(client, {
            actorEmail: req.adminUser!.email,
            actorRole: getActorRole(req),
            action: 'CUSTOMERS_DEDUPLICATED',
            entityType: 'customers',
            entityId: 'dedupe',
            details: `Removed ${idsToDelete.length} duplicate customer record(s) across ${keptGroups} duplicate group(s).`,
          });
        }

        res.json({ ok: true, removedCount: idsToDelete.length, duplicateGroupsCleaned: keptGroups });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Deduplication failed.' });
      }
    }
  );

  /**
   * PATCH /api/v1/customers/:id/authorization — Persist explicit contact permission state
   */
  router.patch(
    '/customers/:id/authorization',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const customerId = String(req.params.id || '').trim();
        const rawPerm = String(req.body?.permissionState || 'UNKNOWN');
        const dbPerm =
          rawPerm === 'VERIFIED_FEEDBACK' || rawPerm === 'VERIFIED_ALL' || rawPerm === 'VERIFIED_ALLOWED'
            ? 'VERIFIED_ALLOWED'
            : rawPerm === 'DENIED'
            ? 'DENIED'
            : 'UNKNOWN';
        const newsletterOptIn = Boolean(req.body?.newsletterOptIn);
        const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : '';
        const nowIso = new Date().toISOString();

        const client = requireConfiguredSupabase(envConfig);
        const { data, error } = await client
          .from('customers')
          .update({
            permission_state: dbPerm,
            newsletter_opt_in: newsletterOptIn,
            authorization_basis: notes || `Verified as ${rawPerm}`,
            authorization_verified_by: req.adminUser!.email,
            authorization_verified_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', customerId)
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'AUTHORIZATION_UPDATED',
          entityType: 'customer',
          entityId: customerId,
          details: `Updated contact permission to ${rawPerm} (newsletter opt-in: ${newsletterOptIn ? 'yes' : 'no'}).`,
        });

        res.json({ ok: true, customer: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update contact authorization.' });
      }
    }
  );

  /**
   * PATCH /api/v1/research/:customerId — Save manual website research override
   */
  router.patch(
    '/research/:customerId',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const customerId = String(req.params.customerId || '').trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const businessName = typeof body.businessName === 'string' ? body.businessName.trim() : null;
        const businessCategory = typeof body.businessCategory === 'string' ? body.businessCategory.trim() : null;
        const observationFact = typeof body.observationFact === 'string' ? body.observationFact.trim() : '';
        const observationExcerpt = typeof body.observationExcerpt === 'string' ? body.observationExcerpt.trim() : '';
        const nowIso = new Date().toISOString();

        const client = requireConfiguredSupabase(envConfig);
        const { data: customer } = await client.from('customers').select('website_url').eq('id', customerId).maybeSingle();
        if (!customer) {
          res.status(404).json({ error: 'Customer not found.' });
          return;
        }

        const observations = observationFact
          ? [
              {
                fact: observationFact,
                sourceUrl: customer.website_url || 'Manual admin verification',
                excerpt: observationExcerpt || observationFact,
              },
            ]
          : [];

        const { data, error } = await client
          .from('customer_research')
          .upsert(
            {
              id: `res_${customerId}`,
              customer_id: customerId,
              fetched_url: customer.website_url || null,
              final_url: customer.website_url || null,
              research_status: 'MANUAL_OVERRIDE',
              business_name: businessName,
              business_type: businessCategory,
              observations,
              confidence: 'MEDIUM',
              model_used: 'manual-override',
              used_fallback: false,
              human_edited: true,
              fetched_at: nowIso,
              updated_at: nowIso,
            },
            { onConflict: 'customer_id' }
          )
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'MANUAL_RESEARCH_UPDATED',
          entityType: 'customer_research',
          entityId: customerId,
          details: 'Saved manual website research facts in Supabase.',
        });

        res.json({ ok: true, research: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save manual research.' });
      }
    }
  );

  /**
   * POST /api/v1/campaigns — Create live campaign cohort and generate invitations & review drafts for eligible customers
   */
  router.post(
    '/campaigns',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const campaignType = (body.campaignType === 'PRODUCT_UPDATE_NEWSLETTER'
          ? 'PRODUCT_UPDATE_NEWSLETTER'
          : 'FEEDBACK_OUTREACH') as CampaignType;
        const dailyCap = Math.min(200, Math.max(1, Number(body.dailyCap || 15)));
        if (!name) {
          res.status(400).json({ error: 'Campaign name is required.' });
          return;
        }

        const client = requireConfiguredSupabase(envConfig);
        const [tplRes, formRes, senderRes, customersRes, researchRes, supRes] = await Promise.all([
          client.from('templates').select('*'),
          client.from('form_versions').select('*').eq('active', true).limit(1).maybeSingle(),
          client.from('sender_profiles').select('*'),
          client.from('customers').select('*').eq('permission_state', 'VERIFIED_ALLOWED').eq('source_deleted', false),
          client.from('customer_research').select('*'),
          client.from('suppressions').select('normalized_email, scope, active').eq('active', true),
        ]);

        const templates = tplRes.data ?? [];
        const senders = senderRes.data ?? [];
        const templateRow =
          templates.find((t) => t.id === body.templateVersionId) ??
          templates.find((t) => t.campaign_type === campaignType) ??
          templates[0];
        const senderRow =
          senders.find((s) => s.id === body.senderProfileId) ??
          senders.find((s) => s.is_default) ??
          senders[0];

        if (!templateRow || !formRes.data || !senderRow) {
          res.status(400).json({ error: 'Baseline template, form version, and sender profile are required.' });
          return;
        }

        const id = `CMP-${new Date().getFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const nowIso = new Date().toISOString();

        const { data: campaign, error: campErr } = await client
          .from('campaigns')
          .insert({
            id,
            name,
            campaign_type: campaignType,
            status: 'DRAFT',
            template_version_id: templateRow.id,
            form_version_id: formRes.data.id,
            sender_profile_id: senderRow.id,
            daily_send_cap: dailyCap,
            test_mode: envConfig.testModeDefault,
            created_by: req.adminUser!.email,
            created_at: nowIso,
            updated_at: nowIso,
          })
          .select('*')
          .single();

        if (campErr) throw new Error(campErr.message);

        // Generate invitations & review drafts for eligible verified customers
        const supMap = new Map((supRes.data ?? []).map((s) => [String(s.normalized_email).toLowerCase(), String(s.scope)]));
        const researchMap = new Map((researchRes.data ?? []).map((r) => [String(r.customer_id), r]));
        const seenEmails = new Set<string>();
        const appOrigin = (envConfig.publicAppUrl || 'https://pwa-feedback-hub.vercel.app').replace(/\/+$/, '');
        let draftsCreated = 0;

        const tplShape: TemplateVersion = {
          id: String(templateRow.id),
          versionNumber: Number(templateRow.version ?? 1),
          name: String(templateRow.name),
          campaignType,
          format: 'plain_text',
          subject: String(templateRow.subject_template),
          fixedBody: String(templateRow.fixed_body),
          includeOptOutUrl: Boolean(templateRow.include_opt_out_url ?? true),
          typography: (templateRow.typography ?? {}) as TypographyConfig,
          mediaAssetIds: [],
          createdAt: nowIso,
          createdBy: req.adminUser!.email,
          isActive: true,
        };
        const senderShape = {
          id: String(senderRow.id),
          label: String(senderRow.label),
          displayName: String(senderRow.display_name),
          fromEmail: String(senderRow.from_email),
          replyToEmail: String(senderRow.reply_to_email),
          signature: String(senderRow.signature),
          providerType: (senderRow.provider_type === 'business_mailbox' ? 'business_mailbox' : 'personal_gmail') as
            | 'business_mailbox'
            | 'personal_gmail',
          n8nCredentialName: String(senderRow.n8n_credential_name ?? ''),
          isDefault: Boolean(senderRow.is_default),
          createdAt: nowIso,
        };

        for (const cust of customersRes.data ?? []) {
          const normEmail = normalizeEmail(cust.normalized_email || cust.email);
          if (!normEmail || cust.removal_status === 'REMOVED' || cust.installation_status === 'REMOVED') continue;
          if (isSubscriptionExpired(cust.expires_on_raw)) continue;
          if (campaignType === 'PRODUCT_UPDATE_NEWSLETTER' && !cust.newsletter_opt_in) continue;
          if (isSuppressedForCampaignType(supMap.get(normEmail), campaignType)) continue;
          if (seenEmails.has(normEmail)) continue;
          seenEmails.add(normEmail);

          const invId = `INV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
          const draftId = `DRF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
          const rawFeedbackToken = `fbk_${crypto.randomBytes(18).toString('hex')}`;
          const rawUnsubToken = `uns_${crypto.randomBytes(18).toString('hex')}`;

          const { error: invErr } = await client.from('campaign_invitations').insert({
            id: invId,
            campaign_id: id,
            customer_id: cust.id,
            feedback_token_hash: sha256HexServer(rawFeedbackToken),
            unsubscribe_token_hash: sha256HexServer(rawUnsubToken),
          });
          if (invErr) continue;

          const resRow = researchMap.get(String(cust.id));
          const observations = Array.isArray(resRow?.observations)
            ? (resRow.observations as Array<{ fact?: string }>)
            : [];
          const greetingObj = resolveGreeting(
            cust.owner_name ? String(cust.owner_name) : null,
            resRow?.business_name ? String(resRow.business_name) : null,
            cust.website_title ? String(cust.website_title) : null,
            cust.website_url ? String(cust.website_url) : null
          );
          const firstFact = observations[0]?.fact?.trim();
          const intro = firstFact
            ? `Your website highlights ${firstFact.replace(/\.$/, '').toLowerCase()}. Offering an installable web app can give returning visitors a straightforward shortcut right from their phone home screen.`
            : 'Thank you for trying Convert to App (PWA) on your Wix site. An installable web app gives returning mobile visitors a quick shortcut to reopen your site directly from their home screen.';

          const renderedBody = renderEmailFromTemplate({
            template: tplShape,
            greeting: greetingObj.greeting,
            personalizedIntro: intro,
            sender: senderShape,
            feedbackUrl: `${appOrigin}/feedback/${rawFeedbackToken}`,
            unsubscribeUrl: `${appOrigin}/unsubscribe/${rawUnsubToken}`,
          });

          const contentHash = computeServerDraftHash({
            toEmail: normEmail,
            subject: tplShape.subject,
            greeting: greetingObj.greeting,
            personalizedIntro: intro,
            renderedBody,
            templateVersionId: tplShape.id,
          });

          const { error: drfErr } = await client.from('email_drafts').insert({
            id: draftId,
            invitation_id: invId,
            campaign_id: id,
            customer_id: cust.id,
            version: 1,
            status: 'READY_FOR_REVIEW',
            to_email: normEmail,
            subject: tplShape.subject,
            greeting: greetingObj.greeting,
            greeting_source: greetingObj.source,
            greeting_warning: greetingObj.warning,
            personalized_intro: intro,
            rendered_body: renderedBody,
            evidence_refs: firstFact ? [0] : [],
            content_hash_sha256: contentHash,
            anti_slop_report: runAntiSlopCheck(intro, [], firstFact ? [0] : [], 20, 65, !firstFact),
            updated_at: nowIso,
          });
          if (!drfErr) draftsCreated++;
        }

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'CAMPAIGN_CREATED',
          entityType: 'campaign',
          entityId: id,
          details: `Created campaign "${name}" (${campaignType}, cap ${dailyCap}/day) with ${draftsCreated} review draft(s).`,
        });

        res.status(201).json({ ok: true, campaign, draftsCreated });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create campaign.' });
      }
    }
  );

  /**
   * PATCH /api/v1/campaigns/:id — Update live campaign status
   */
  router.patch(
    '/campaigns/:id',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const campaignId = String(req.params.id || '').trim();
        const status = String(req.body?.status || '').toUpperCase();
        const allowed = ['DRAFT', 'DRY_RUN_READY', 'ACTIVE', 'PAUSED', 'COMPLETED'];
        if (!allowed.includes(status)) {
          res.status(400).json({ error: `Invalid campaign status. Allowed: ${allowed.join(', ')}` });
          return;
        }
        const client = requireConfiguredSupabase(envConfig);
        const { data, error } = await client
          .from('campaigns')
          .update({ status, updated_at: new Date().toISOString() })
          .eq('id', campaignId)
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: `CAMPAIGN_${status}`,
          entityType: 'campaign',
          entityId: campaignId,
          details: `Campaign status updated to ${status}.`,
        });

        res.json({ ok: true, campaign: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update campaign status.' });
      }
    }
  );

  /**
   * PATCH /api/v1/drafts/:id — Edit draft content (DB trigger automatically invalidates prior approval)
   */
  router.patch(
    '/drafts/:id',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const draftId = String(req.params.id || '').trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
        const greeting = typeof body.greeting === 'string' ? body.greeting.trim() : '';
        const personalizedIntro = typeof body.personalizedIntro === 'string' ? body.personalizedIntro.trim() : '';
        const renderedBody = typeof body.renderedBody === 'string' ? body.renderedBody : '';

        if (!subject || !renderedBody) {
          res.status(400).json({ error: 'Subject and renderedBody are required.' });
          return;
        }

        const client = requireConfiguredSupabase(envConfig);
        const { data: existing } = await client.from('email_drafts').select('*').eq('id', draftId).maybeSingle();
        if (!existing) {
          res.status(404).json({ error: 'Draft not found.' });
          return;
        }
        if (existing.status === 'SENT') {
          res.status(409).json({ error: 'Sent drafts are immutable and cannot be edited.' });
          return;
        }

        const { data: campaign } = await client
          .from('campaigns')
          .select('template_version_id')
          .eq('id', existing.campaign_id)
          .maybeSingle();

        const nextHash = computeServerDraftHash({
          toEmail: String(existing.to_email),
          subject,
          greeting,
          personalizedIntro,
          renderedBody,
          templateVersionId: String(campaign?.template_version_id || 'tpl_default'),
        });

        const wasApproved = existing.status === 'APPROVED' || existing.status === 'QUEUED';
        const { data, error } = await client
          .from('email_drafts')
          .update({
            version: Number(existing.version ?? 1) + 1,
            subject,
            greeting,
            personalized_intro: personalizedIntro,
            rendered_body: renderedBody,
            content_hash_sha256: nextHash,
            status: wasApproved ? 'INVALIDATED' : 'READY_FOR_REVIEW',
            approved_version: null,
            approved_content_hash: null,
            approved_by: null,
            approved_at: null,
            disapproved_reason: null,
          })
          .eq('id', draftId)
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: wasApproved ? 'DRAFT_EDITED_APPROVAL_INVALIDATED' : 'DRAFT_EDITED',
          entityType: 'email_draft',
          entityId: draftId,
          details: wasApproved
            ? 'Edited approved draft; version incremented and prior approval invalidated.'
            : 'Updated draft copy in review editor.',
        });

        res.json({ ok: true, draft: data, wasApproved });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save draft.' });
      }
    }
  );

  /**
   * POST /api/v1/drafts/:id/decision — Disapprove or Skip a draft
   */
  router.post(
    '/drafts/:id/decision',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const draftId = String(req.params.id || '').trim();
        const decision = String(req.body?.decision || '').toUpperCase();
        const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : null;
        if (decision !== 'DISAPPROVED' && decision !== 'SKIPPED') {
          res.status(400).json({ error: 'Decision must be DISAPPROVED or SKIPPED (use /approve for approvals).' });
          return;
        }
        const client = requireConfiguredSupabase(envConfig);
        const { data, error } = await client
          .from('email_drafts')
          .update({
            status: decision,
            approved_version: null,
            approved_content_hash: null,
            approved_by: null,
            approved_at: null,
            disapproved_reason: decision === 'DISAPPROVED' ? reason || 'Disapproved during review' : null,
          })
          .eq('id', draftId)
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: `DRAFT_${decision}`,
          entityType: 'email_draft',
          entityId: draftId,
          details: decision === 'DISAPPROVED' ? `Disapproved: ${reason || 'No reason provided'}` : 'Marked skipped.',
        });

        res.json({ ok: true, draft: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update draft decision.' });
      }
    }
  );

  /**
   * PATCH /api/v1/templates/:id — Save template copy, typography, and media attachments
   */
  router.patch(
    '/templates/:id',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const templateId = String(req.params.id || '').trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
        const fixedBody = typeof body.fixedBody === 'string' ? body.fixedBody : '';
        if (!subject || !fixedBody) {
          res.status(400).json({ error: 'Template subject and fixedBody are required.' });
          return;
        }

        const client = requireConfiguredSupabase(envConfig);
        const { data: existing } = await client.from('templates').select('version').eq('id', templateId).maybeSingle();
        if (!existing) {
          res.status(404).json({ error: 'Template not found.' });
          return;
        }

        const { data, error } = await client
          .from('templates')
          .update({
            version: Number(existing.version ?? 1) + 1,
            subject_template: subject,
            fixed_body: fixedBody,
            include_opt_out_url: body.includeOptOutUrl !== false,
            typography: body.typography && typeof body.typography === 'object' ? body.typography : {},
            attachment_ids: Array.isArray(body.mediaAssetIds) ? body.mediaAssetIds.map(String) : [],
            updated_by: req.adminUser!.email,
            updated_at: new Date().toISOString(),
          })
          .eq('id', templateId)
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'TEMPLATE_UPDATED',
          entityType: 'template',
          entityId: templateId,
          details: `Saved template ${templateId} v${data.version}.`,
        });

        res.json({ ok: true, template: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save template.' });
      }
    }
  );

  /**
   * POST /api/v1/media & DELETE /api/v1/media/:id — Bounded media asset registry (<= 2 MB)
   */
  router.post(
    '/media',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const filename = typeof body.filename === 'string' ? body.filename.trim() : '';
        const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
        const sizeBytes = Number(body.sizeBytes || 0);
        const allowedMime = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
        if (!filename || !allowedMime.includes(mimeType) || sizeBytes <= 0 || sizeBytes > 2 * 1024 * 1024) {
          res.status(400).json({ error: 'Valid PNG/JPG/WebP/PDF filename and size <= 2 MB required.' });
          return;
        }
        const id = `MED-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
        const checksum = sha256HexServer(`${id}:${safeName}:${sizeBytes}:${Date.now()}`);
        const client = requireConfiguredSupabase(envConfig);
        const { data, error } = await client
          .from('media_assets')
          .insert({
            id,
            name: filename,
            mime_type: mimeType,
            size_bytes: sizeBytes,
            storage_bucket: 'workspace-media',
            storage_path: `uploads/${id}-${safeName}`,
            checksum_sha256: checksum,
            uploaded_by: req.adminUser!.email,
          })
          .select('*')
          .single();
        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'MEDIA_ASSET_UPLOADED',
          entityType: 'media_asset',
          entityId: id,
          details: `Registered media asset "${filename}" (${mimeType}, ${sizeBytes} bytes).`,
        });

        res.status(201).json({ ok: true, asset: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to register media asset.' });
      }
    }
  );

  router.delete(
    '/media/:id',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const client = requireConfiguredSupabase(envConfig);
        const { error } = await client.from('media_assets').delete().eq('id', id);
        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'MEDIA_ASSET_DELETED',
          entityType: 'media_asset',
          entityId: id,
          details: `Deleted media asset ${id}.`,
        });

        res.json({ ok: true, id });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete media asset.' });
      }
    }
  );

  /**
   * POST /api/v1/feedback/manual-reply & PATCH /api/v1/feedback/:id
   */
  router.post(
    '/feedback/manual-reply',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const customerId = typeof body.customerId === 'string' && body.customerId.trim() ? body.customerId.trim() : null;
        const campaignId = typeof body.campaignId === 'string' && body.campaignId.trim() ? body.campaignId.trim() : null;
        const rawRating = body.rating !== null && body.rating !== undefined && body.rating !== '' ? Number(body.rating) : null;
        const rating = rawRating !== null && rawRating >= 1 && rawRating <= 5 ? Math.round(rawRating) : null;
        const workingWell = typeof body.workingWell === 'string' ? body.workingWell.trim().slice(0, 2000) : '';
        const difficulties = typeof body.difficulties === 'string' ? body.difficulties.trim().slice(0, 2000) : '';
        const featureRequests = typeof body.featureRequests === 'string' ? body.featureRequests.trim().slice(0, 2000) : '';
        const followUpConsent = body.followUpConsent === 'yes' || body.followUpConsent === true;

        const client = requireConfiguredSupabase(envConfig);
        let invitationId: string | null = null;
        if (customerId && campaignId) {
          const { data: inv } = await client
            .from('campaign_invitations')
            .select('id')
            .eq('customer_id', customerId)
            .eq('campaign_id', campaignId)
            .maybeSingle();
          invitationId = inv?.id ?? null;
        }

        const id = `RSP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const { data, error } = await client
          .from('feedback_responses')
          .insert({
            id,
            invitation_id: invitationId,
            campaign_id: campaignId,
            customer_id: customerId,
            source: 'gmail_reply_manual',
            satisfaction_rating: rating,
            whats_working: workingWell,
            difficulties,
            feature_requests: featureRequests,
            improvement_areas: ['Documentation & support'],
            follow_up_consent: followUpConsent,
            triage_status: followUpConsent ? 'NEEDS_FOLLOW_UP' : 'NEW',
            internal_notes: `Logged manually by ${req.adminUser!.email} from direct Gmail reply.`,
          })
          .select('*')
          .single();

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'MANUAL_EMAIL_REPLY_LOGGED',
          entityType: 'feedback_response',
          entityId: id,
          details: `Logged direct Gmail reply for customer ${customerId ?? 'unlinked'}.`,
        });

        res.status(201).json({ ok: true, response: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to log Gmail reply.' });
      }
    }
  );

  router.patch(
    '/feedback/:id',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const body = (req.body ?? {}) as Record<string, unknown>;
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (typeof body.triageStatus === 'string') {
          const mapped =
            body.triageStatus === 'ARCHIVED' || body.triageStatus === 'PLANNED'
              ? 'REVIEWED'
              : body.triageStatus;
          if (['NEW', 'REVIEWED', 'NEEDS_FOLLOW_UP', 'RESOLVED', 'IGNORED'].includes(mapped)) {
            patch.triage_status = mapped;
          }
        }
        if (typeof body.analystNotes === 'string') {
          patch.internal_notes = body.analystNotes.slice(0, 2000);
        }
        const client = requireConfiguredSupabase(envConfig);
        const { data, error } = await client
          .from('feedback_responses')
          .update(patch)
          .eq('id', id)
          .select('*')
          .single();
        if (error) throw new Error(error.message);

        if (typeof body.backlogItemId === 'string' && body.backlogItemId.trim()) {
          const { data: bItem } = await client
            .from('backlog_items')
            .select('linked_response_ids')
            .eq('id', body.backlogItemId.trim())
            .maybeSingle();
          if (bItem) {
            const prevIds = Array.isArray(bItem.linked_response_ids) ? bItem.linked_response_ids.map(String) : [];
            if (!prevIds.includes(id)) {
              await client
                .from('backlog_items')
                .update({ linked_response_ids: [...prevIds, id], updated_at: new Date().toISOString() })
                .eq('id', body.backlogItemId.trim());
            }
          }
        }

        const changes: string[] = [];
        if (patch.triage_status) changes.push(`status=${String(patch.triage_status)}`);
        if (typeof body.analystNotes === 'string') changes.push('analystNotes updated');
        if (typeof body.backlogItemId === 'string') {
          changes.push(body.backlogItemId ? `linked backlog ${body.backlogItemId}` : 'unlinked backlog');
        }
        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'FEEDBACK_TRIAGED',
          entityType: 'feedback_response',
          entityId: id,
          details: `Updated feedback triage (${changes.join(', ') || 'tags/metadata'}).`,
        });

        res.json({ ok: true, response: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update feedback triage.' });
      }
    }
  );

  /**
   * POST /api/v1/backlog — Create product improvement backlog item
   */
  router.post(
    '/backlog',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN', 'REVIEWER']),
    async (req: Request, res: Response) => {
      try {
        const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
        const category = typeof req.body?.category === 'string' ? req.body.category.trim() : 'feature_request';
        const rawPri = String(req.body?.priority || 'MEDIUM').toUpperCase();
        const priority = ['HIGH', 'MEDIUM', 'LOW'].includes(rawPri) ? rawPri : 'MEDIUM';
        if (!title) {
          res.status(400).json({ error: 'Backlog item title is required.' });
          return;
        }
        const id = `BKL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const client = requireConfiguredSupabase(envConfig);
        const { data, error } = await client
          .from('backlog_items')
          .insert({
            id,
            title,
            category,
            priority,
            status: 'OPEN',
            linked_response_ids: [],
          })
          .select('*')
          .single();
        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'BACKLOG_ITEM_CREATED',
          entityType: 'backlog_item',
          entityId: id,
          details: `Created backlog item "${title}" (${category}, priority=${priority}).`,
        });

        res.status(201).json({ ok: true, item: data });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create backlog item.' });
      }
    }
  );

  /**
   * PATCH /api/v1/send-attempts/:id/reconcile — Resolve DELIVERY_UNKNOWN attempt after Gmail Sent check
   */
  router.patch(
    '/send-attempts/:id/reconcile',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const attemptId = String(req.params.id || '').trim();
        const resolution = String(req.body?.resolution || '').toUpperCase();
        if (resolution !== 'SENT' && resolution !== 'FAILED_SAFE') {
          res.status(400).json({ error: 'Resolution must be SENT or FAILED_SAFE.' });
          return;
        }
        const client = requireConfiguredSupabase(envConfig);
        const { data: attempt } = await client.from('send_attempts').select('*').eq('id', attemptId).maybeSingle();
        if (!attempt) {
          res.status(404).json({ error: 'Send attempt not found.' });
          return;
        }
        const nowIso = new Date().toISOString();
        const { error: updErr } = await client
          .from('send_attempts')
          .update({
            status: resolution,
            error_message:
              resolution === 'SENT'
                ? null
                : `Confirmed not present in Gmail Sent folder by ${req.adminUser!.email}.`,
            sent_at: resolution === 'SENT' ? attempt.sent_at || nowIso : null,
            updated_at: nowIso,
          })
          .eq('id', attemptId);
        if (updErr) throw new Error(updErr.message);

        await client
          .from('email_drafts')
          .update({ status: resolution === 'SENT' ? 'SENT' : 'READY_FOR_REVIEW', updated_at: nowIso })
          .eq('id', attempt.draft_id);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'DELIVERY_UNKNOWN_RECONCILED',
          entityType: 'send_attempt',
          entityId: attemptId,
          details: `Manually reconciled DELIVERY_UNKNOWN attempt as ${resolution}.`,
        });

        res.json({ ok: true, id: attemptId, resolution });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reconcile send attempt.' });
      }
    }
  );

  /**
   * POST /api/v1/service-tokens/:id/revoke — Revoke an n8n service token immediately
   */
  router.post(
    '/service-tokens/:id/revoke',
    requireWorkspaceRoles(envConfig, ['OWNER', 'ADMIN']),
    async (req: Request, res: Response) => {
      try {
        const tokenId = String(req.params.id || '').trim();
        const client = requireConfiguredSupabase(envConfig);
        const nowIso = new Date().toISOString();
        const { error } = await client
          .from('service_tokens')
          .update({ status: 'revoked', revoked_at: nowIso })
          .eq('id', tokenId);
        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: req.adminUser!.email,
          actorRole: getActorRole(req),
          action: 'SERVICE_TOKEN_REVOKED',
          entityType: 'service_token',
          entityId: tokenId,
          details: `Revoked n8n service token ${tokenId}.`,
        });

        res.json({ ok: true, id: tokenId });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to revoke service token.' });
      }
    }
  );

  /**
   * POST /api/v1/audit-events/client — Log verified client-side actions (auth, CSV/JSON exports, clipboard copies, previews)
   * Uses a strict action allowlist and derives actor identity & role strictly on the server.
   */
  router.post('/audit-events/client', async (req: Request, res: Response) => {
    try {
      const allowedClientActions = new Set([
        'ADMIN_SIGNED_IN',
        'ADMIN_SIGNED_OUT',
        'DATA_EXPORTED',
        'AUDIT_LOG_EXPORTED',
        'DRAFT_COPIED_TO_CLIPBOARD',
        'WORKSPACE_SYNC_REQUESTED',
        'PUBLIC_PREVIEW_OPENED',
      ]);
      const action = typeof req.body?.action === 'string' ? req.body.action.trim().toUpperCase() : '';
      if (!allowedClientActions.has(action)) {
        res.status(400).json({ error: 'Unsupported client audit action.' });
        return;
      }
      const entityType =
        typeof req.body?.entityType === 'string' && req.body.entityType.trim()
          ? req.body.entityType.trim().slice(0, 60)
          : 'workspace';
      const entityId =
        typeof req.body?.entityId === 'string' && req.body.entityId.trim()
          ? req.body.entityId.trim().slice(0, 120)
          : 'workspace';
      const details =
        typeof req.body?.details === 'string' && req.body.details.trim()
          ? req.body.details.trim().slice(0, 500)
          : action;

      const client = requireConfiguredSupabase(envConfig);
      const member = await getMemberRoleByEmail(client, req.adminUser!.email);
      const actorRole =
        member?.role ?? (envConfig.supabase.adminAllowlistEmails.includes(req.adminUser!.email) ? 'OWNER' : 'ANALYST');

      await recordAuditEvent(client, {
        actorEmail: req.adminUser!.email,
        actorRole,
        action,
        entityType,
        entityId,
        details,
      });

      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to log audit event.' });
    }
  });

  return router;
}
