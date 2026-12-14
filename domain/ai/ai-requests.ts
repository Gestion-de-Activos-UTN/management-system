import type { Payload } from 'payload'
import type { AiRequest } from '@/app/types/payload-types'
import { addAuditEvent } from '@/domain/audit/builder'
import { withTransaction } from '@/domain/with-transaction'
import { AiError, KEY_LEVEL_AI_ERRORS, TRANSIENT_AI_ERRORS, type AiUsage } from './openrouter'

// Shared persistence of the LLM layer: every request that reached OpenRouter is one ai-requests
// row plus one ai_processing AuditLog event, in the same transaction ("no audit, no change").
// Failed requests are recorded too: the data already left SIAM.

export const CONTENT_FAILURE_BLOCK_MS = 24 * 60 * 60 * 1000
export const ACCOUNT_FAILURE_BLOCK_MS = 60 * 60 * 1000

export type AiRequestKind = AiRequest['kind']

/**
 * Requests of one use made today (UTC) by an organization, for the daily cap. Failures of the key
 * or the model are not the organization's consumption and do not count.
 * Counted, then spent without a lock: safe only while each job runs exclusively (payload.config.ts)
 * and counts its own kind. Calling it from a concurrent path needs a lock or a counter row.
 */
export async function requestsToday(
  payload: Payload,
  organizationId: string,
  kind: AiRequestKind,
  now: Date
): Promise<number> {
  const start = new Date(now)
  start.setUTCHours(0, 0, 0, 0)
  const { totalDocs } = await payload.count({
    collection: 'ai-requests',
    overrideAccess: true,
    where: {
      organization: { equals: organizationId },
      kind: { equals: kind },
      createdAt: { greater_than_equal: start.toISOString() },
      // Never not_in alone: NULL NOT IN (...) is NULL in PostgreSQL and would drop generated rows.
      or: [{ error_code: { exists: false } }, { error_code: { not_in: [...KEY_LEVEL_AI_ERRORS] } }],
    },
  })
  return totalDocs
}

/**
 * Logs and tells the job to stop the whole run: the key or the model fails for everyone.
 * ponytail: one failed request per run while the key is down; add a global breaker if that is too
 * noisy in the audit log.
 */
export function stopsRun(payload: Payload, job: string, result: unknown): result is AiError {
  if (!(result instanceof AiError) || !KEY_LEVEL_AI_ERRORS.has(result.kind)) return false
  payload.logger.error({ job, error_code: result.kind }, `[ai] ${job} detenido: ${result.kind}`)
  return true
}

/** A content failure blocks its fingerprint for 24 h, an account one 1 h; transient ones never. */
export const isBlockingFailure = (
  row: Pick<AiRequest, 'outcome' | 'error_code' | 'createdAt'>,
  now: Date
) =>
  row.outcome === 'failed' &&
  Boolean(row.error_code) &&
  !TRANSIENT_AI_ERRORS.has(row.error_code!) &&
  now.getTime() - new Date(row.createdAt).getTime() <
    (row.error_code === 'account' ? ACCOUNT_FAILURE_BLOCK_MS : CONTENT_FAILURE_BLOCK_MS)

export interface RecordInput {
  organizationId: string
  officeId?: string | null
  kind: AiRequestKind
  controlKey?: string
  assetId?: string
  fingerprint: string
  model: string
  promptVersion: string
  groundingVersion?: string
  result: { output: Record<string, unknown>; usage: AiUsage; suggestedType?: string } | AiError
  /** Action-specific, never the prompt nor the answer (audit-log/01 §2). */
  auditPayload: Record<string, unknown>
}

export async function recordAiRequest(payload: Payload, input: RecordInput): Promise<AiRequest> {
  const failed = input.result instanceof AiError ? input.result : null
  const usage = input.result.usage
  return withTransaction(payload, undefined, async req => {
    const row = await payload.create({
      collection: 'ai-requests',
      overrideAccess: true,
      req,
      data: {
        organization: input.organizationId,
        office: input.officeId ?? null,
        kind: input.kind,
        control_key: input.controlKey ?? null,
        asset: input.assetId ?? null,
        fingerprint: input.fingerprint,
        outcome: failed ? 'failed' : 'generated',
        error_code: failed?.kind ?? null,
        output: failed ? null : (input.result as { output: Record<string, unknown> }).output,
        suggested_type: failed
          ? null
          : ((input.result as { suggestedType?: AiRequest['suggested_type'] }).suggestedType ??
            null),
        model: input.model,
        prompt_version: input.promptVersion,
        grounding_version: input.groundingVersion ?? null,
        tokens_in: usage.tokens_in,
        tokens_out: usage.tokens_out,
        cost: usage.cost,
        generation_id: usage.generation_id,
      },
    })
    await addAuditEvent(req, {
      action:
        input.kind === 'control_explanation'
          ? 'ai.explanation_generated'
          : 'ai.asset_type_suggested',
      scope: {
        kind: 'organization',
        organizationId: input.organizationId,
        ...(input.officeId ? { officeIds: [input.officeId] } : {}),
      },
      entity: { type: 'ai_request', id: String(row.id) },
      actor: { type: 'system' },
      origin: 'job',
      payload: {
        ...input.auditPayload,
        fingerprint: input.fingerprint,
        model: input.model,
        prompt_version: input.promptVersion,
        result: failed ? 'failed' : 'generated',
        ...(failed ? { error_code: failed.kind } : {}),
      },
    })
    return row
  })
}

/** Job input of a forced run («Generar ahora»): one organization, skipping waits and blocks. */
export const aiRunDeps = (input: { organization_id?: string | null; force?: boolean | null }) =>
  input.organization_id
    ? { organizationIds: [input.organization_id], force: input.force === true }
    : {}
