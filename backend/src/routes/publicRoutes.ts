import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { maskEmailForRole } from '../../../shared/domain';
import type { OptOutScope } from '../../../shared/types';
import type { BackendEnvConfig } from '../config/env';
import {
  applyImmediateSuppression,
  recordAuditEvent,
  requireConfiguredSupabase,
  sha256HexServer,
} from '../services/supabaseStore';

const ALLOWED_OPT_OUT_SCOPES = new Set<OptOutScope>(['feedback', 'newsletter', 'all']);

export function createPublicRoutes(envConfig: BackendEnvConfig): Router {
  const router = Router();

  /**
   * Phase 5: GET /api/public/feedback/:token
   * Independent of local n8n. Validates SHA-256 hashed opaque token and returns
   * branded form configuration with zero email PII in URL or response.
   */
  router.get('/feedback/:token', async (req: Request, res: Response) => {
    try {
      const rawToken = String(req.params.token || '').trim();
      if (rawToken.length < 16 || rawToken.length > 160) {
        res.status(404).json({ error: 'Invalid or expired feedback link.' });
        return;
      }

      const client = requireConfiguredSupabase(envConfig);
      const tokenHash = sha256HexServer(rawToken);

      const { data: invitation, error } = await client
        .from('campaign_invitations')
        .select('id, campaign_id, customer_id, feedback_submitted_at')
        .eq('feedback_token_hash', tokenHash)
        .maybeSingle();

      if (error || !invitation) {
        res.status(404).json({ error: 'Invalid or expired feedback link.' });
        return;
      }

      const [{ data: settings }, { data: customer }, { data: campaign }] = await Promise.all([
        client.from('workspace_settings').select('customer_facing_brand').eq('id', 1).maybeSingle(),
        client.from('customers').select('website_title').eq('id', invitation.customer_id).maybeSingle(),
        client.from('campaigns').select('form_version_id').eq('id', invitation.campaign_id).maybeSingle(),
      ]);

      const { data: formVersion } = campaign?.form_version_id
        ? await client.from('form_versions').select('*').eq('id', campaign.form_version_id).maybeSingle()
        : { data: null };

      res.json({
        valid: true,
        alreadySubmitted: Boolean(invitation.feedback_submitted_at),
        brand: settings?.customer_facing_brand || 'Convert to App (PWA)',
        siteLabel: customer?.website_title || 'Your Wix Site',
        form: formVersion
          ? {
              version: formVersion.version,
              title: formVersion.title,
              introCopy: formVersion.intro_copy,
              privacyNoticeText: formVersion.privacy_notice_text,
              privacyPolicyUrl: formVersion.privacy_policy_url,
              improvementOptions: formVersion.improvement_options,
              typography: formVersion.typography,
            }
          : null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load feedback form.';
      const status = msg.includes('Supabase is not configured') ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  /**
   * Phase 5: POST /api/public/feedback/:token
   * Records identifiable customer feedback directly in Supabase (independent of local n8n).
   */
  router.post('/feedback/:token', async (req: Request, res: Response) => {
    try {
      const rawToken = String(req.params.token || '').trim();
      if (rawToken.length < 16 || rawToken.length > 160) {
        res.status(404).json({ error: 'Invalid or expired feedback link.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const ratingRaw = body.satisfactionRating;
      const satisfactionRating =
        typeof ratingRaw === 'number' && Number.isInteger(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5
          ? ratingRaw
          : null;
      const whatsWorking = typeof body.whatsWorking === 'string' ? body.whatsWorking.trim().slice(0, 3000) : '';
      const difficulties = typeof body.difficulties === 'string' ? body.difficulties.trim().slice(0, 3000) : '';
      const featureRequests = typeof body.featureRequests === 'string' ? body.featureRequests.trim().slice(0, 3000) : '';
      const improvementAreas = Array.isArray(body.improvementAreas)
        ? body.improvementAreas.filter((x): x is string => typeof x === 'string').slice(0, 10)
        : [];
      const followUpConsent = Boolean(body.followUpConsent);

      if (!satisfactionRating && !whatsWorking && !difficulties && !featureRequests) {
        res.status(400).json({ error: 'Please share a rating or at least one comment before submitting.' });
        return;
      }

      const client = requireConfiguredSupabase(envConfig);
      const tokenHash = sha256HexServer(rawToken);

      const { data: invitation } = await client
        .from('campaign_invitations')
        .select('id, campaign_id, customer_id, feedback_submitted_at')
        .eq('feedback_token_hash', tokenHash)
        .maybeSingle();

      if (!invitation) {
        res.status(404).json({ error: 'Invalid or expired feedback link.' });
        return;
      }

      const dedupeKey = `native_form:${invitation.id}`;
      const { data: existingResponse } = await client
        .from('feedback_responses')
        .select('id')
        .eq('dedupe_key', dedupeKey)
        .maybeSingle();

      if (existingResponse) {
        await recordAuditEvent(client, {
          actorEmail: 'public_feedback_token',
          actorRole: 'CUSTOMER_PUBLIC',
          action: 'FEEDBACK_DUPLICATE_IGNORED',
          entityType: 'feedback_response',
          entityId: String(existingResponse.id),
          details: `Ignored duplicate native feedback submission for invitation ${invitation.id}.`,
        });
        res.status(200).json({
          ok: true,
          duplicate: true,
          responseId: existingResponse.id,
          message: 'Your feedback was already recorded. Thank you!',
        });
        return;
      }

      const responseId = `resp_${crypto.randomBytes(6).toString('hex')}`;
      const nowIso = new Date().toISOString();

      const { error: insertErr } = await client.from('feedback_responses').insert({
        id: responseId,
        invitation_id: invitation.id,
        campaign_id: invitation.campaign_id,
        customer_id: invitation.customer_id,
        dedupe_key: dedupeKey,
        source: 'native_form',
        satisfaction_rating: satisfactionRating,
        whats_working: whatsWorking,
        difficulties,
        feature_requests: featureRequests,
        improvement_areas: improvementAreas,
        follow_up_consent: followUpConsent,
        triage_status: 'NEW',
        submitted_at: nowIso,
      });

      if (insertErr) {
        throw new Error(`Could not save feedback: ${insertErr.message}`);
      }

      await client
        .from('campaign_invitations')
        .update({ feedback_submitted_at: nowIso })
        .eq('id', invitation.id);

      await recordAuditEvent(client, {
        actorEmail: 'public_feedback_token',
        actorRole: 'CUSTOMER_PUBLIC',
        action: 'FEEDBACK_SUBMITTED',
        entityType: 'feedback_response',
        entityId: responseId,
        details: `Native form response linked to invitation ${invitation.id} (followUpConsent=${followUpConsent}).`,
      });

      res.status(201).json({
        ok: true,
        duplicate: false,
        responseId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to submit feedback.';
      const status = msg.includes('Supabase is not configured') ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  /**
   * Phase 5: GET /api/public/unsubscribe/:token
   * STRICTLY READ-ONLY (scanner-safe). Visiting this URL alone NEVER triggers opt-out.
   */
  router.get('/unsubscribe/:token', async (req: Request, res: Response) => {
    try {
      const rawToken = String(req.params.token || '').trim();
      if (rawToken.length < 16 || rawToken.length > 160) {
        res.status(404).json({ error: 'Invalid or expired unsubscribe link.' });
        return;
      }

      const client = requireConfiguredSupabase(envConfig);
      const tokenHash = sha256HexServer(rawToken);

      const { data: invitation } = await client
        .from('campaign_invitations')
        .select('id, campaign_id, customer_id')
        .eq('unsubscribe_token_hash', tokenHash)
        .maybeSingle();

      if (!invitation) {
        res.status(404).json({ error: 'Invalid or expired unsubscribe link.' });
        return;
      }

      const [{ data: customer }, { data: settings }] = await Promise.all([
        client.from('customers').select('normalized_email, website_title').eq('id', invitation.customer_id).maybeSingle(),
        client.from('workspace_settings').select('customer_facing_brand').eq('id', 1).maybeSingle(),
      ]);

      const { data: existingSuppression } = customer?.normalized_email
        ? await client
            .from('suppressions')
            .select('scope, active, updated_at')
            .eq('normalized_email', customer.normalized_email)
            .maybeSingle()
        : { data: null };

      res.json({
        valid: true,
        readOnlyCheck: true,
        brand: settings?.customer_facing_brand || 'Convert to App (PWA)',
        maskedEmail: maskEmailForRole(customer?.normalized_email ?? null, false),
        currentSuppression: existingSuppression?.active
          ? { scope: existingSuppression.scope, updatedAt: existingSuppression.updated_at }
          : null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify unsubscribe link.';
      const status = msg.includes('Supabase is not configured') ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  /**
   * Phase 5: POST /api/public/unsubscribe/:token
   * Requires explicit `{ confirmed: true, scope }`. Immediately updates Supabase suppression list
   * and blocks previously approved or queued drafts matching the recipient & scope.
   */
  router.post('/unsubscribe/:token', async (req: Request, res: Response) => {
    try {
      const rawToken = String(req.params.token || '').trim();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const confirmed = body.confirmed === true;
      const scope = String(body.scope || 'all') as OptOutScope;

      if (!confirmed) {
        res.status(400).json({ error: 'Explicit confirmation is required to update email preferences.' });
        return;
      }
      if (!ALLOWED_OPT_OUT_SCOPES.has(scope)) {
        res.status(400).json({ error: 'Invalid opt-out scope. Choose feedback, newsletter, or all.' });
        return;
      }

      const client = requireConfiguredSupabase(envConfig);
      const tokenHash = sha256HexServer(rawToken);

      const { data: invitation } = await client
        .from('campaign_invitations')
        .select('id, campaign_id, customer_id')
        .eq('unsubscribe_token_hash', tokenHash)
        .maybeSingle();

      if (!invitation) {
        res.status(404).json({ error: 'Invalid or expired unsubscribe link.' });
        return;
      }

      const { data: customer } = await client
        .from('customers')
        .select('id, normalized_email')
        .eq('id', invitation.customer_id)
        .maybeSingle();

      if (!customer?.normalized_email) {
        res.status(404).json({ error: 'No email address associated with this link.' });
        return;
      }

      const result = await applyImmediateSuppression(client, {
        normalizedEmail: String(customer.normalized_email),
        customerId: String(customer.id),
        campaignId: String(invitation.campaign_id),
        scope,
        source: 'public_unsubscribe_page',
        reason: `Customer confirmed opt-out (${scope}) via native unsubscribe page.`,
        actorEmail: 'public_unsubscribe_token',
      });

      res.json({
        ok: true,
        scope,
        suppressionId: result.suppressionId,
        blockedDraftsCount: result.blockedDraftsCount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process opt-out request.';
      const status = msg.includes('Supabase is not configured') ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  return router;
}
