import type { PayloadRequest } from 'payload'
import type { TenantContext } from '@/access/tenant/resolveTenantContext'
import { requestsToday } from '@/domain/ai/ai-requests'
import {
  normalizeOrganizationAi,
  organizationAiConfig,
  type OrganizationAiSettings,
} from '@/domain/ai/config'
import { auditActor } from '@/domain/audit/actor'
import { addAuditEvent } from '@/domain/audit/builder'
import type { AuditActionCode } from '@/domain/audit/catalog'
import { requestNetwork } from '@/domain/audit/network-context'
import { organizationFeatures } from '@/domain/subscriptions/features'
import type { AiRunUse, OrganizationAiUpdate } from '@/modules/platform-ai/schema'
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

const RUN_TASK = {
  explanations: { task: 'explain-controls', kind: 'control_explanation', feature: 'risk_score' },
  asset_types: { task: 'suggest-asset-types', kind: 'asset_type', feature: 'asset_inventory' },
} as const

/**
 * «Generar ahora» of the platform «IA» section: queues one forced run of an AI job for one
 * organization. The run skips the quiet period and the 24 h block of content failures, but keeps
 * the daily cap and the suspension. Runs inside the caller's transaction and organization lock, so
 * two clicks cannot queue it twice.
 */
export async function requestOrganizationAiRun(
  req: PayloadRequest,
  ctx: TenantContext,
  organizationId: string,
  use: AiRunUse
): Promise<{ queued: true }> {
  const { task, kind, feature } = RUN_TASK[use]
  const organization = (
    await req.payload.find({
      collection: 'organizations',
      where: { id: { equals: organizationId } },
      overrideAccess: true,
      depth: 0,
      limit: 1,
      select: { name: true, is_active: true },
      req,
    })
  ).docs[0]
  if (!organization) throw new AdminDomainError('organization_not_found', 404)
  if (organization.is_active === false)
    throw new AdminDomainError('organization_inactive', 409, 'La organización está inactiva.')
  if (!(await organizationFeatures(req, organizationId))[feature])
    throw new AdminDomainError(
      'feature_disabled',
      409,
      'El plan de la organización no incluye esta función.'
    )
  const settings = await organizationAiConfig(req.payload, organizationId)
  const config = use === 'explanations' ? settings.explanation : settings.asset
  if (!config.enabled)
    throw new AdminDomainError(
      'ai_disabled',
      409,
      'La IA está suspendida o apagada para este uso en la organización.'
    )
  if ((await requestsToday(req.payload, organizationId, kind, new Date())) >= config.dailyLimit)
    throw new AdminDomainError('daily_limit_reached', 409, 'La organización ya usó su tope de hoy.')
  // Few open jobs per task: filtering the input here avoids querying inside the json column.
  const open = await req.payload.find({
    collection: 'payload-jobs',
    req,
    overrideAccess: true,
    depth: 0,
    pagination: false,
    select: { input: true },
    where: {
      and: [
        { taskSlug: { equals: task } },
        { completedAt: { exists: false } },
        { hasError: { not_equals: true } },
      ],
    },
  })
  if (
    open.docs.some(
      job => (job.input as { organization_id?: string } | null)?.organization_id === organizationId
    )
  )
    throw new AdminDomainError(
      'already_queued',
      409,
      'Ya hay una generación en curso para esta organización.'
    )
  await req.payload.jobs.queue({
    req,
    task,
    queue: 'ai',
    input: { organization_id: organizationId, force: true },
  })
  await addAuditEvent(req, {
    action: 'ai.run_requested',
    scope: { kind: 'organization', organizationId },
    entity: { type: 'organization', id: organizationId },
    actor: auditActor(ctx),
    origin: 'interactive',
    payload: { entity_snapshot: { label: organization.name }, use },
    network: requestNetwork(req),
  })
  return { queued: true }
}
