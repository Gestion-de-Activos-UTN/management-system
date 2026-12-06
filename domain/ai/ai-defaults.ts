import type { PayloadRequest } from 'payload'
import type { TenantContext } from '@/access/tenant/resolveTenantContext'
import { auditActor } from '@/domain/audit/actor'
import { addAuditEvent } from '@/domain/audit/builder'
import { requestNetwork } from '@/domain/audit/network-context'
import type { PlatformAiDefaultsInput } from '@/modules/platform-ai/schema'
import { platformAiDefaults, type PlatformAiDefaults } from './config'

export const AI_DEFAULTS_LOCK = 'ai-settings'

const state = (value: number | null) =>
  value === null ? { state: 'null' as const } : { state: 'value' as const, value }

/**
 * Changes the platform-wide default daily caps (global `ai-settings`), in the platform audit chain.
 * Runs inside the caller's transaction and lock; without real changes it writes nothing.
 */
export async function updatePlatformAiDefaults(
  req: PayloadRequest,
  ctx: TenantContext,
  input: PlatformAiDefaultsInput
): Promise<PlatformAiDefaults> {
  const before = await platformAiDefaults(req.payload)
  const fields = (['explanation_daily_limit', 'asset_daily_limit'] as const).filter(
    field => before[field] !== input[field]
  )
  if (!fields.length) return before
  await req.payload.updateGlobal({
    slug: 'ai-settings',
    data: input,
    overrideAccess: true,
    depth: 0,
    req,
  })
  await addAuditEvent(req, {
    action: 'ai.default_limits_change',
    scope: { kind: 'platform' },
    entity: { type: 'platform_setting', id: 'ai-settings' },
    actor: auditActor(ctx),
    origin: 'interactive',
    payload: {
      entity_snapshot: { label: 'Topes diarios de IA por defecto' },
      changes: fields.map(field => ({
        field: `ai.${field}`,
        before: state(before[field]),
        after: state(input[field]),
      })),
    },
    network: requestNetwork(req),
  })
  return { ...input }
}
