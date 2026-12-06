import type { AiErrorKind } from '@/domain/ai/openrouter'

// One entry per error kind: a new kind without its label does not compile.
export const AI_ERROR_LABELS: Record<AiErrorKind, { label: string; hint: string }> = {
  account: {
    label: 'Sin crédito o key inválida',
    hint: 'Revisar el saldo y la key en OpenRouter. Se reintenta sola en la próxima corrida.',
  },
  rate_limited: {
    label: 'Cupo del proveedor agotado',
    hint: 'Transitorio: se reintenta en la próxima corrida. Si persiste, cambiar de modelo.',
  },
  no_compliant_provider: {
    label: 'Sin proveedor ZDR para el modelo',
    hint: 'El modelo no tiene hoy un endpoint que no guarde datos: cambiar de modelo.',
  },
  timeout: {
    label: 'Sin respuesta a tiempo',
    hint: 'Transitorio: se reintenta en la próxima corrida.',
  },
  upstream: {
    label: 'Error del proveedor',
    hint: 'Transitorio: se reintenta en la próxima corrida.',
  },
  invalid_output: {
    label: 'Respuesta mal formada',
    hint: 'El modelo no respetó el formato. Si es frecuente, revisar con pnpm ai:eval.',
  },
  validation_failed: {
    label: 'Respuesta rechazada por SIAM',
    hint: 'El modelo inventó cifras o controles. Si es frecuente, revisar con pnpm ai:eval.',
  },
}
