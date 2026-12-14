import type { PayloadRequest } from 'payload'
import type { TenantContext } from '@/access/tenant/resolveTenantContext'
import type { AiFeedback } from '@/app/types/payload-types'
import { auditActor } from '@/domain/audit/actor'
import { addAuditEvent } from '@/domain/audit/builder'
import { requestNetwork } from '@/domain/audit/network-context'
import { AdminDomainError } from '@/domain/organizations/admin-actions'
import type { AiFeedbackInput } from '@/modules/risk/schema'

export type AiVote = { vote: AiFeedback['vote']; reason: AiFeedback['reason'] | null }

/**
 * A person's 👍/👎 on one AI explanation of their organization. Runs inside the caller's
 * transaction. The same vote again changes nothing and writes no event.
 */
export async function voteAiExplanation(
  req: PayloadRequest,
  ctx: TenantContext,
  requestId: string,
  input: AiFeedbackInput
): Promise<AiVote> {
  const organizationId = ctx.organizationId!
  const aiRequest = (
    await req.payload.find({
      collection: 'ai-requests',
      overrideAccess: true,
      depth: 0,
      limit: 1,
      select: { control_key: true },
      where: {
        id: { equals: requestId },
        organization: { equals: organizationId },
        kind: { equals: 'control_explanation' },
        outcome: { equals: 'generated' },
      },
      req,
    })
  ).docs[0]
  // Another organization's or a failed request reads as missing: no existence leak.
  if (!aiRequest) throw new AdminDomainError('explanation_not_found', 404)
  const after: AiVote = { vote: input.vote, reason: input.vote === 'down' ? input.reason! : null }
  const existing = (
    await req.payload.find({
      collection: 'ai-feedback',
      overrideAccess: true,
      depth: 0,
      limit: 1,
      where: { user: { equals: ctx.userId }, ai_request: { equals: requestId } },
      req,
    })
  ).docs[0]
  const before: AiVote | null = existing
    ? { vote: existing.vote, reason: existing.reason ?? null }
    : null
  if (before && before.vote === after.vote && before.reason === after.reason) return after
  const row = existing
    ? await req.payload.update({
        collection: 'ai-feedback',
        id: existing.id,
        data: after,
        overrideAccess: true,
        depth: 0,
        req,
      })
    : await req.payload.create({
        collection: 'ai-feedback',
        data: { organization: organizationId, user: ctx.userId, ai_request: requestId, ...after },
        overrideAccess: true,
        depth: 0,
        req,
      })
  await addAuditEvent(req, {
    action: 'ai.explanation_feedback',
    scope: { kind: 'organization', organizationId },
    entity: { type: 'ai_request', id: requestId },
    actor: auditActor(ctx),
    origin: 'interactive',
    payload: {
      control_key: aiRequest.control_key,
      feedback_id: String(row.id),
      before,
      after,
    },
    network: requestNetwork(req),
  })
  return after
}
