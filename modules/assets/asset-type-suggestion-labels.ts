import type { StatusTone } from '@/components/ui/StatusBadge'
import type { SuggestionOrigin } from '@/domain/ai/asset-suggestions'
import type { EvidenceSignal } from '@/domain/ai/fingerprints'

// Origin of the suggested type, always visible (documentation/planes/capa-llm §2.6).
export const SUGGESTION_ORIGIN_LABEL: Record<SuggestionOrigin, string> = {
  // Not shown: the identification card already names the type and the scan data behind it.
  heuristic: 'Según las reglas del escaneo',
  ai: 'Sugerido por IA',
  awaiting_ai: 'Esperando sugerencia de IA',
  disagree: 'Las reglas y la IA no coinciden',
}

export const SUGGESTION_ORIGIN_TONE: Record<SuggestionOrigin, StatusTone> = {
  heuristic: 'neutral',
  ai: 'info',
  awaiting_ai: 'neutral',
  disagree: 'warning',
}

export const SUGGESTION_CONFIDENCE_LABEL = { low: 'baja', medium: 'media', high: 'alta' } as const

const SIGNAL_LABEL: Record<string, string> = {
  vendor: 'Fabricante',
  mac_kind: 'Tipo de MAC',
  hostname: 'Nombre de host',
  name: 'Nombre en la red',
  gateway_match: 'Coincide con el gateway de la red',
  scanner_host: 'Aloja el escáner de SIAM',
  os: 'Sistema operativo',
  device_type: 'Clase de dispositivo según Nmap',
  port: 'Puerto abierto',
}

/** «Puerto abierto TCP 9100: jetdirect». Values are SIAM's own observed evidence. */
export function evidenceSignalLabel(signal: EvidenceSignal): string {
  const [prefix, ...rest] = signal.id.split(':')
  const base =
    prefix === 'port'
      ? `${SIGNAL_LABEL.port} ${rest.join(' ').toUpperCase()}`
      : (SIGNAL_LABEL[prefix] ?? prefix)
  return signal.value === true ? base : `${base}: ${String(signal.value)}`
}
