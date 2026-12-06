import type { Endpoint } from 'payload'
import { getTenantContext } from '@/access/tenant/resolveTenantContext'
import { canDo } from '@/access/rbac/permissions'
import { assertOfficeInScope } from '@/collections/NonNetworkAssets/invariants'
import { assertOrganizationMatches } from '@/access/tenant/assertOrganizationMatches'
import { relationId } from '@/lib/relationId'
import { loadAssetSuggestion } from '@/domain/ai/asset-suggestions'

const json = (body: unknown, status = 200) => Response.json(body, { status })

/**
 * Type suggestion of one network asset: the heuristic, the AI one when there is, and where the
 * shown suggestion comes from (docs/ai-layer.md). Read-only; confirming stays in /identify.
 */
export const assetTypeSuggestionEndpoint: Endpoint = {
  path: '/v1/assets/:id/type-suggestion',
  method: 'get',
  handler: async req => {
    const ctx = await getTenantContext(req)
    if (!ctx?.isActive) return json({ error: 'unauthenticated' }, 401)
    if (!canDo(ctx.role, 'assets', 'read', ctx.organizationId))
      return json({ error: 'forbidden' }, 403)

    const asset = await req.payload
      .findByID({
        collection: 'assets',
        id: req.routeParams?.id as string,
        overrideAccess: true,
        req,
        depth: 0,
      })
      .catch(() => null)
    if (!asset) return json({ error: 'not_found' }, 404)
    const unrestricted = ctx.isPlatformAdmin && !ctx.organizationId
    assertOfficeInScope(relationId(asset.office), ctx.officeIds, unrestricted)
    assertOrganizationMatches(relationId(asset.organization), ctx.organizationId, unrestricted)

    const view = await loadAssetSuggestion(
      req.payload,
      { ...asset, organization: relationId(asset.organization) },
      new Date()
    )
    // OS candidates are technical evidence: their values only reach those who can read it.
    const technical = canDo(ctx.role, 'scan-reports', 'read_technical', ctx.organizationId)
    if (view.ai && !technical)
      view.ai.signals = view.ai.signals.map(signal =>
        signal.id.startsWith('os:') || signal.id.startsWith('device_type:')
          ? { ...signal, value: true }
          : signal
      )
    return json(view)
  },
}
