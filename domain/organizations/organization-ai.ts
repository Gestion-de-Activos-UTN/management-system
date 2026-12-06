import type { PayloadRequest } from 'payload'
import type { TenantContext } from '@/access/tenant/resolveTenantContext'
import { normalizeOrganizationAi, type OrganizationAiSettings } from '@/domain/ai/config'
import { auditActor } from '@/domain/audit/actor'
import { addAuditEvent } from '@/domain/audit/builder'
import type { AuditActionCode } from '@/domain/audit/catalog'
import { requestNetwork } from '@/domain/audit/network-context'
import type { OrganizationAiUpdate } from '@/modules/platform-ai/schema'
import { AdminDomainError } from './admin-actions'

const state = (value: boolean | number | null) =>
  value === null ? { state: 'null' as const } : { state: 'value' as const, value }

/**
 * Suspends, resumes or changes the daily caps of one organization's AI (platform «IA» section).
 * Runs inside the caller's transaction and organization lock. Each kind of change is one audit
 * event; a request without real changes writes nothing.
 */
export async function updateOrganizationAi(
  req: PayloadRequest,
  ctx: TenantContext,
  organizationId: string,
  input: OrganizationAiUpdate
): Promise<OrganizationAiSettings> {
  const organization = (
    await req.payload.find({
      collection: 'organizations',
      where: { id: { equals: organizationId } },
      overrideAccess: true,
      depth: 0,
      limit: 1,
      select: { name: true },
      req,
    })
  ).docs[0]
  if (!organization) throw new AdminDomainError('organization_not_found', 404)
  const subscription = (
    await req.payload.find({
      collection: 'subscriptions',
      where: { organization: { equals: organizationId } },
      overrideAccess: true,
      depth: 0,
      limit: 1,
      select: { ai: true },
      req,
    })
  ).docs[0]
  // createOrgWithAdmin always creates it with its level and limits: never invented here.
  if (!subscription) throw new AdminDomainError('subscription_missing', 409)

  const before = normalizeOrganizationAi(subscription.ai)
  const suspending = input.suspended && !before.suspended
  if (suspending && !input.reason)
    throw new AdminDomainError('reason_required', 400, 'Suspender la IA requiere un motivo.')
  // The reason belongs to the suspension event: changing it later would be an unaudited edit.
  if (input.reason !== undefined && !suspending)
    throw new AdminDomainError(
      'reason_not_applicable',
      400,
      'El motivo solo se indica al suspender la IA.'
    )
  const after: OrganizationAiSettings = {
    suspended: input.suspended,
    suspended_reason: suspending ? input.reason! : input.suspended ? before.suspended_reason : null,
    suspended_at: !input.suspended
      ? null
      : suspending
        ? new Date().toISOString()
        : before.suspended_at,
    explanation_daily_limit: input.explanation_daily_limit,
    asset_daily_limit: input.asset_daily_limit,
  }
  const limits = (['explanation_daily_limit', 'asset_daily_limit'] as const).filter(
    field => before[field] !== after[field]
  )
  if (before.suspended === after.suspended && !limits.length) return before

  await req.payload.update({
    collection: 'subscriptions',
    id: subscription.id,
    data: { ai: after },
    overrideAccess: true,
    depth: 0,
    req,
  })
  const event = (action: AuditActionCode, payload: Record<string, unknown>) =>
    addAuditEvent(req, {
      action,
      scope: { kind: 'organization', organizationId },
      entity: { type: 'organization', id: organizationId },
      actor: auditActor(ctx),
      origin: 'interactive',
      payload: { entity_snapshot: { label: organization.name }, ...payload },
      network: requestNetwork(req),
    })
  if (before.suspended !== after.suspended)
    await event(after.suspended ? 'organization.ai_suspend' : 'organization.ai_resume', {
      changes: [
        { field: 'ai.suspended', before: state(before.suspended), after: state(after.suspended) },
      ],
      ...(after.suspended ? { reason: after.suspended_reason } : {}),
    })
  if (limits.length)
    await event('organization.ai_limits_change', {
      changes: limits.map(field => ({
        field: `ai.${field}`,
        before: state(before[field]),
        after: state(after[field]),
      })),
    })
  return after
}
