import type { StatusTone } from '@/components/ui/StatusBadge'

// Status badges of the platform «IA» section and of the organizations list (SYSTEM_PROMPT §3).

export type AiOrganizationStatus = 'active' | 'suspended'
export const AI_ORGANIZATION_STATUS_LABELS: Record<AiOrganizationStatus, string> = {
  active: 'Activa',
  suspended: 'Suspendida',
}
/** Short label next to an organization's name, outside the «IA» section. */
export const AI_SUSPENDED_SHORT_LABEL = 'IA suspendida'
export const AI_ORGANIZATION_STATUS_TONES: Record<AiOrganizationStatus, StatusTone> = {
  active: 'success',
  suspended: 'danger',
}

export type AiUseStatus = 'on' | 'off'
export const AI_USE_STATUS_LABELS: Record<AiUseStatus, string> = {
  on: 'Activo',
  off: 'Apagado',
}
export const AI_USE_STATUS_TONES: Record<AiUseStatus, StatusTone> = {
  on: 'success',
  off: 'neutral',
}

/** An inactive organization still listed for its AI history. */
export const INACTIVE_ORGANIZATION_LABEL = 'Inactiva'
export const INACTIVE_ORGANIZATION_TONE: StatusTone = 'neutral'
