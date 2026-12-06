import type { PayloadRequest } from 'payload'
import { getTenantContext, type TenantContext } from '@/access/tenant/resolveTenantContext'

// RF-25a: platform-panel endpoints act only for a PlatformAdmin outside ?asOrganization=; the
// organization comes from the route, never from the visited context.
export async function requirePlatformAdmin(req: PayloadRequest): Promise<TenantContext | Response> {
  const ctx = await getTenantContext(req)
  if (!ctx || !ctx.isActive) return Response.json({ error: 'unauthenticated' }, { status: 401 })
  if (!ctx.isPlatformAdmin || ctx.organizationId)
    return Response.json({ error: 'forbidden' }, { status: 403 })
  return ctx
}
