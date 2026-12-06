import type { TenantContext } from '@/access/tenant/resolveTenantContext'
import type { AuditActor } from './builder'

/** The person behind an interactive request: the PlatformAdmin with its real role, or the user. */
export function auditActor(ctx: TenantContext): AuditActor {
  if (ctx.isPlatformAdmin) return { type: 'platform_admin', id: ctx.userId, role: 'platform_admin' }
  // canDo ya rechazó un rol nulo; si faltara, no se inventa uno para el evento.
  if (!ctx.role) throw new Error('AuditLog: la persona no tiene rol en el contexto.')
  return { type: 'user', id: ctx.userId, role: ctx.role }
}
