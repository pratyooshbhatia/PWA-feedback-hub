import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { CampaignType, ServiceTokenScope } from '../../../shared/types';
import type { BackendEnvConfig } from '../config/env';
import { fetchSanitizedGoogleSheet } from '../services/googleSheets';
import {
  computeServerDraftHash,
  createLiveBackupSnapshot,
  isSuppressedForCampaignType,
  verifyTokenHashMatch,
} from '../services/outreachEngine';
import {
  recordAuditEvent,
  requireConfiguredSupabase,
  upsertSanitizedCustomers,
} from '../services/supabaseStore';

function requireN8nScope(envConfig: BackendEnvConfig, requiredScope: ServiceTokenScope) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Missing n8n service Bearer token.' });
        return;
      }
      const presented = authHeader.slice('Bearer '.length).trim();
      const client = requireConfiguredSupabase(envConfig);
      const { data: rows } = await client
        .from('service_tokens')
        .select('id, scope, token_hash_sha256, status, grace_expires_at')
        .eq('scope', requiredScope)
        .in('status', ['active', 'grace_period']);

      const verified = verifyTokenHashMatch(
        presented,
        (rows ?? []).map((r) => ({
          id: String(r.id),
          scope: r.scope as ServiceTokenScope,
          tokenHashSha256: String(r.token_hash_sha256),
          status: r.status as 'active' | 'grace_period' | 'revoked',
          graceExpiresAt: r.grace_expires_at ? String(r.grace_expires_at) : null,
        })),
        requiredScope,
        process.env.N8N_BOOTSTRAP_TOKEN_SHA256
      );

      if (!verified) {
        await recordAuditEvent(client, {
          actorEmail: 'unknown-n8n-caller',
          actorRole: 'N8N_WORKER',
          action: 'N8N_AUTH_REJECTED',
          entityType: 'service_token',
          entityId: requiredScope,
          details: `Rejected invalid, expired, or wrong-scope Bearer token on ${req.path} (required scope: ${requiredScope}).`,
        });
        res.status(403).json({ error: `Invalid, expired, or wrong-scope service token for ${requiredScope}.` });
        return;
      }

      if (verified.id !== 'env_bootstrap') {
        await client
          .from('service_tokens')
          .update({ last_used_at: new Date().toISOString() })
          .eq('id', verified.id);
      }

      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Service token verification failed.';
      res.status(msg.includes('Supabase is not configured') ? 503 : 500).json({ error: msg });
    }
  };
}

export function createN8nRoutes(envConfig: BackendEnvConfig): Router {
  const router = Router();

  /**
   * Phase 6: POST /api/v1/n8n/sync-sheet
   * Scheduled/manual local n8n CE workflow calling sanitized 14-column Google Sheet sync.
   */
  router.post('/sync-sheet', requireN8nScope(envConfig, 'n8n_sync'), async (_req: Request, res: Response) => {
    try {
      const sheetId = process.env.GOOGLE_SHEET_SANITIZED_ID?.trim();
      const saB64 = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64?.trim();
      if (!sheetId || !saB64) {
        res.status(503).json({ error: 'Sanitized Google Sheet credentials are not configured.' });
        return;
      }
      const client = requireConfiguredSupabase(envConfig);
      const sheetResult = await fetchSanitizedGoogleSheet({ sheetId, serviceAccountB64: saB64 });
      const dbResult = await upsertSanitizedCustomers(
        client,
        sheetResult.sanitizedRows,
        sheetResult.duplicateEmailGroups
      );
      await recordAuditEvent(client, {
        actorEmail: 'local-n8n-sync-worker',
        actorRole: 'N8N_WORKER',
        action: 'N8N_SHEET_SYNC_COMPLETED',
        entityType: 'customers',
        entityId: sheetId,
        details: `Scheduled n8n sheet sync upserted ${dbResult.upserted} row(s), flagged ${dbResult.markedSourceDeleted} source-deleted, stripped ${sheetResult.ignoredSensitiveColumns.length} sensitive column(s).`,
      });
      res.json({ ok: true, ...dbResult, ignoredSensitiveColumns: sheetResult.ignoredSensitiveColumns });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'n8n sheet sync failed.' });
    }
  });

  /**
   * Phase 6 & 8: POST /api/v1/n8n/send-worker/lease
   * Leases up to `batchSize` (default 1, max 5) APPROVED drafts from ACTIVE campaigns.
   * Re-checks live suppression, immutable SHA-256 content hash, daily send cap, and
   * PRODUCTION_SENDING_ENABLED right before returning dispatch instructions to n8n.
   */
  router.post(
    '/send-worker/lease',
    requireN8nScope(envConfig, 'n8n_send_worker'),
    async (req: Request, res: Response) => {
      try {
        const workerId = typeof req.body?.workerId === 'string' ? req.body.workerId.slice(0, 64) : 'local-n8n-ce';
        const requestedBatch = Number(req.body?.batchSize ?? 1);
        const batchSize = Number.isFinite(requestedBatch) ? Math.min(Math.max(1, requestedBatch), 5) : 1;

        const client = requireConfiguredSupabase(envConfig);
        const { data: settings } = await client.from('workspace_settings').select('*').eq('id', 1).maybeSingle();
        const dailyCap = Number(settings?.global_daily_send_cap ?? 15);
        const adminTestEmail = String(settings?.admin_test_email || '').trim();

        // Count sends today for daily cap enforcement
        const startOfDayIso = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
        const { count: sentToday } = await client
          .from('send_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'SENT')
          .eq('is_test_send', false)
          .gte('sent_at', startOfDayIso);

        const remainingToday = Math.max(0, dailyCap - (sentToday ?? 0));

        // Fetch ACTIVE campaigns
        const { data: activeCampaigns } = await client
          .from('campaigns')
          .select('*')
          .eq('status', 'ACTIVE');

        if (!activeCampaigns || activeCampaigns.length === 0) {
          res.json({ ok: true, leased: [], reason: 'No ACTIVE campaigns.' });
          return;
        }

        const leasedJobs: Array<Record<string, unknown>> = [];
        const leaseExpiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

        for (const campaign of activeCampaigns) {
          if (leasedJobs.length >= batchSize) break;
          const isTestCampaign = Boolean(campaign.test_mode);

          // Hard safety lock: non-test sends require BOTH env flag AND workspace_settings flag
          if (!isTestCampaign && (!envConfig.productionSendingEnabled || !settings?.production_sending_enabled)) {
            continue;
          }
          if (!isTestCampaign && remainingToday - leasedJobs.length <= 0) {
            continue;
          }
          if (isTestCampaign && !adminTestEmail) {
            continue;
          }

          const { data: sender } = await client
            .from('sender_profiles')
            .select('*')
            .eq('id', campaign.sender_profile_id)
            .maybeSingle();

          const { data: approvedDrafts } = await client
            .from('email_drafts')
            .select('*')
            .eq('campaign_id', campaign.id)
            .eq('status', 'APPROVED')
            .limit(batchSize);

          for (const draft of approvedDrafts ?? []) {
            if (leasedJobs.length >= batchSize) break;

            // Revalidate live suppression immediately before every dispatch
            const { data: suppression } = await client
              .from('suppressions')
              .select('scope, active')
              .eq('normalized_email', String(draft.to_email).toLowerCase())
              .maybeSingle();

            if (
              suppression?.active &&
              isSuppressedForCampaignType(String(suppression.scope), campaign.campaign_type as CampaignType)
            ) {
              await client.from('email_drafts').update({ status: 'BLOCKED_SUPPRESSED' }).eq('id', draft.id);
              await recordAuditEvent(client, {
                actorEmail: workerId,
                actorRole: 'N8N_WORKER',
                action: 'DRAFT_BLOCKED_SUPPRESSED',
                entityType: 'email_draft',
                entityId: String(draft.id),
                details: `Blocked draft during send lease because recipient is suppressed (${suppression.scope}).`,
              });
              continue;
            }

            // Revalidate immutable SHA-256 approval hash
            const recomputed = computeServerDraftHash({
              toEmail: String(draft.to_email),
              subject: String(draft.subject),
              greeting: String(draft.greeting),
              personalizedIntro: String(draft.personalized_intro),
              renderedBody: String(draft.rendered_body),
              templateVersionId: String(campaign.template_version_id),
            });

            if (recomputed !== draft.approved_content_hash) {
              await client.from('email_drafts').update({ status: 'INVALIDATED' }).eq('id', draft.id);
              await recordAuditEvent(client, {
                actorEmail: workerId,
                actorRole: 'N8N_WORKER',
                action: 'DRAFT_INVALIDATED_HASH',
                entityType: 'email_draft',
                entityId: String(draft.id),
                details: 'Invalidated draft during send lease because content hash no longer matches approved hash.',
              });
              continue;
            }

            // Never auto-retry DELIVERY_UNKNOWN attempts
            const { data: priorUnknown } = await client
              .from('send_attempts')
              .select('id')
              .eq('invitation_id', draft.invitation_id)
              .in('status', ['SENT', 'LEASED', 'DELIVERY_UNKNOWN'])
              .maybeSingle();

            if (priorUnknown && !isTestCampaign) continue;

            const attemptId = `att_${crypto.randomBytes(6).toString('hex')}`;
            const idempotencyKey = `${campaign.id}:${draft.customer_id}:v${draft.approved_version}:${isTestCampaign ? 'test_' + Date.now() : 'live'}`;
            const actualRecipient = isTestCampaign ? adminTestEmail : String(draft.to_email);

            const { error: leaseErr } = await client.from('send_attempts').insert({
              id: attemptId,
              invitation_id: draft.invitation_id,
              campaign_id: campaign.id,
              customer_id: draft.customer_id,
              draft_id: draft.id,
              approved_draft_version: draft.approved_version,
              approved_content_hash: draft.approved_content_hash,
              idempotency_key: idempotencyKey,
              is_test_send: isTestCampaign,
              recipient_email: actualRecipient,
              sender_from_email: sender?.from_email || 'unconfigured@example.com',
              status: 'LEASED',
              lease_owner: workerId,
              lease_expires_at: leaseExpiresAt,
            });

            if (leaseErr) continue;

            await client.from('email_drafts').update({ status: 'SENDING' }).eq('id', draft.id);

            await recordAuditEvent(client, {
              actorEmail: workerId,
              actorRole: 'N8N_WORKER',
              action: 'SEND_JOB_LEASED',
              entityType: 'send_attempt',
              entityId: attemptId,
              details: `Leased ${isTestCampaign ? 'test' : 'live'} send job for campaign ${campaign.id} (draft ${draft.id} v${draft.approved_version}).`,
            });

            leasedJobs.push({
              attemptId,
              idempotencyKey,
              isTestSend: isTestCampaign,
              to: actualRecipient,
              originalCustomerEmail: isTestCampaign ? draft.to_email : undefined,
              subject: isTestCampaign ? `[TEST MODE] ${draft.subject}` : draft.subject,
              bodyText: draft.rendered_body,
              senderFromEmail: sender?.from_email || null,
              replyTo: sender?.reply_to_email || sender?.from_email || null,
              senderDisplayName: sender?.display_name || null,
              senderProviderType: sender?.provider_type || 'personal_gmail',
              n8nCredentialName: sender?.n8n_credential_name || null,
              leaseExpiresAt,
            });
          }
        }

        res.json({
          ok: true,
          productionSendingEnabled: envConfig.productionSendingEnabled && Boolean(settings?.production_sending_enabled),
          remainingDailyCap: remainingToday,
          leased: leasedJobs,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Send worker lease failed.' });
      }
    }
  );

  /**
   * Phase 6: POST /api/v1/n8n/send-worker/report
   * Records Gmail delivery outcome (`SENT`, `FAILED_SAFE`, or `DELIVERY_UNKNOWN` hard hold).
   */
  router.post(
    '/send-worker/report',
    requireN8nScope(envConfig, 'n8n_send_worker'),
    async (req: Request, res: Response) => {
      try {
        const attemptId = typeof req.body?.attemptId === 'string' ? req.body.attemptId.trim() : '';
        const outcome = String(req.body?.outcome || '');
        const rawMessageId =
          typeof req.body?.gmailMessageId === 'string' && req.body.gmailMessageId.trim()
            ? req.body.gmailMessageId.trim()
            : typeof req.body?.providerMessageId === 'string' && req.body.providerMessageId.trim()
            ? req.body.providerMessageId.trim()
            : null;
        const gmailMessageId = rawMessageId ? rawMessageId.slice(0, 255) : null;
        const gmailThreadId =
          typeof req.body?.gmailThreadId === 'string' && req.body.gmailThreadId.trim()
            ? req.body.gmailThreadId.trim().slice(0, 255)
            : null;
        const allowedTransports = [
          'gmail_oauth2',
          'gmail_smtp',
          'google_workspace_mcp',
          'workspace_cli',
          'custom_smtp',
        ] as const;
        const transport =
          typeof req.body?.transport === 'string' &&
          (allowedTransports as readonly string[]).includes(req.body.transport.trim())
            ? req.body.transport.trim()
            : 'gmail_oauth2';
        const errorMessage = typeof req.body?.errorMessage === 'string' ? req.body.errorMessage.slice(0, 500) : null;

        if (!attemptId || !['SENT', 'FAILED_SAFE', 'DELIVERY_UNKNOWN'].includes(outcome)) {
          res.status(400).json({ error: 'Valid attemptId and outcome (SENT | FAILED_SAFE | DELIVERY_UNKNOWN) required.' });
          return;
        }

        const client = requireConfiguredSupabase(envConfig);
        const { data: attempt } = await client.from('send_attempts').select('*').eq('id', attemptId).maybeSingle();
        if (!attempt) {
          res.status(404).json({ error: 'Send attempt not found.' });
          return;
        }

        const nowIso = new Date().toISOString();
        await client
          .from('send_attempts')
          .update({
            status: outcome,
            gmail_message_id: gmailMessageId,
            gmail_thread_id: gmailThreadId,
            error_message: errorMessage,
            sent_at: outcome === 'SENT' ? nowIso : null,
            lease_owner: null,
            lease_expires_at: null,
            updated_at: nowIso,
          })
          .eq('id', attemptId);

        if (outcome === 'SENT') {
          await client.from('email_drafts').update({ status: 'SENT', updated_at: nowIso }).eq('id', attempt.draft_id);
        }

        await recordAuditEvent(client, {
          actorEmail: 'local-n8n-send-worker',
          actorRole: 'N8N_WORKER',
          action: `SEND_${outcome}`,
          entityType: 'send_attempt',
          entityId: attemptId,
          details:
            outcome === 'SENT'
              ? `Accepted via ${transport} (msg=${gmailMessageId ?? 'n/a'}, thread=${gmailThreadId ?? 'n/a'}).`
              : `Outcome ${outcome} via ${transport}: ${errorMessage || 'Manual check required before retry.'}`,
        });

        res.json({ ok: true, attemptId, outcome, transport });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Report delivery outcome failed.' });
      }
    }
  );

  /**
   * Phase 6: POST /api/v1/n8n/backups/run
   * Scheduled local Docker n8n CE automated backup trigger.
   */
  router.post('/backups/run', requireN8nScope(envConfig, 'n8n_backup'), async (_req: Request, res: Response) => {
    try {
      const client = requireConfiguredSupabase(envConfig);
      const backup = await createLiveBackupSnapshot(client, {
        trigger: 'scheduled_n8n',
        actorEmail: 'local-n8n-backup-worker',
      });
      await client
        .from('workspace_settings')
        .update({ last_scheduled_backup_missed: false, updated_at: new Date().toISOString() })
        .eq('id', 1);

      res.status(201).json({
        ok: true,
        id: backup.id,
        checksumSha256: backup.checksumSha256,
        sizeBytes: backup.sizeBytes,
        recordCounts: backup.recordCounts,
        snapshotJson: backup.json,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Scheduled backup failed.' });
    }
  });

  /**
   * Phase 8 (v2 Optional — Disabled by default): POST /api/v1/n8n/v2/ingest-thread-reply
   * Strictly restricted to known outbound `gmail_thread_id`s created by this app.
   */
  router.post(
    '/v2/ingest-thread-reply',
    requireN8nScope(envConfig, 'n8n_v2_reply_sync'),
    async (req: Request, res: Response) => {
      try {
        const client = requireConfiguredSupabase(envConfig);
        const { data: settings } = await client
          .from('workspace_settings')
          .select('v2_gmail_reply_sync_enabled')
          .eq('id', 1)
          .maybeSingle();

        if (!settings?.v2_gmail_reply_sync_enabled) {
          res.status(403).json({
            error: 'v2 Direct Gmail Thread Reply Sync is disabled by workspace policy.',
          });
          return;
        }

        const gmailThreadId = typeof req.body?.gmailThreadId === 'string' ? req.body.gmailThreadId.trim() : '';
        const gmailMessageId = typeof req.body?.gmailMessageId === 'string' ? req.body.gmailMessageId.trim() : '';
        const replyText = typeof req.body?.replyText === 'string' ? req.body.replyText.trim().slice(0, 4000) : '';

        if (!gmailThreadId || !gmailMessageId || !replyText) {
          res.status(400).json({ error: 'gmailThreadId, gmailMessageId, and replyText are required.' });
          return;
        }

        // Strict privacy guard: only ingest replies matching an outbound thread created by this app
        const { data: matchedSend } = await client
          .from('send_attempts')
          .select('invitation_id, campaign_id, customer_id')
          .eq('gmail_thread_id', gmailThreadId)
          .eq('status', 'SENT')
          .maybeSingle();

        if (!matchedSend) {
          res.status(404).json({ error: 'Thread ID does not match any known outbound campaign message.' });
          return;
        }

        const responseId = `resp_${crypto.randomBytes(6).toString('hex')}`;
        const { error } = await client.from('feedback_responses').upsert(
          {
            id: responseId,
            invitation_id: matchedSend.invitation_id,
            campaign_id: matchedSend.campaign_id,
            customer_id: matchedSend.customer_id,
            gmail_thread_id: gmailThreadId,
            gmail_message_id: gmailMessageId,
            dedupe_key: `gmail_reply:${gmailMessageId}`,
            source: 'gmail_reply_sync_v2',
            difficulties: replyText,
            follow_up_consent: true,
            triage_status: 'NEW',
          },
          { onConflict: 'gmail_message_id', ignoreDuplicates: true }
        );

        if (error) throw new Error(error.message);

        await recordAuditEvent(client, {
          actorEmail: 'local-n8n-reply-sync',
          actorRole: 'N8N_WORKER',
          action: 'N8N_GMAIL_REPLY_INGESTED',
          entityType: 'feedback_response',
          entityId: responseId,
          details: `Ingested direct Gmail thread reply (thread=${gmailThreadId}, campaign=${matchedSend.campaign_id}).`,
        });

        res.status(201).json({ ok: true, responseId, gmailThreadId });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'v2 thread reply ingestion failed.' });
      }
    }
  );

  return router;
}
