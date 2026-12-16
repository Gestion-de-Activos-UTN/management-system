import type { EvidenceSignal } from '@/domain/ai/fingerprints'
import { SCANNED_ASSET_TYPE_OPTIONS } from '@/domain/assets/asset-types'

const TYPE_LABEL = new Map<string, string>(
  SCANNED_ASSET_TYPE_OPTIONS.map(option => [option.value, option.label])
)
/** One name per type everywhere: the label of the identification select. */
export const assetTypeLabel = (type: string) => TYPE_LABEL.get(type) ?? type

export const SUGGESTION_CONFIDENCE_LABEL = { low: 'Baja', medium: 'Media', high: 'Alta' } as const
export const RULES_TIER_LABEL = { likely: 'Probable', possible: 'Posible' } as const

export interface SignalParts {
  label: string
  /** Observed value, shown as technical text; null when the label says it all. */
  value: string | null
}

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

/** «Puerto abierto TCP 9100» + «jetdirect». Values are SIAM's own observed evidence. */
export function evidenceSignalParts(signal: EvidenceSignal): SignalParts {
  const [prefix, ...rest] = signal.id.split(':')
  const label =
    prefix === 'port'
      ? `${SIGNAL_LABEL.port} ${rest.join(' ').toUpperCase()}`
      : (SIGNAL_LABEL[prefix] ?? prefix)
  return { label, value: signal.value === true ? null : String(signal.value) }
}

// Name sources as the protocols are written: «Nombre SSDP», «Nombre mDNS».
const capitalize = (text: string) =>
  (text.charAt(0).toUpperCase() + text.slice(1))
    .replace(/\b(ssdp|netbios|llmnr|ptr|dns)\b/g, word => word.toUpperCase())
    .replace(/\bmdns\b/g, 'mDNS')

/** Rule signals are phrases like `fabricante "Dell"` (domain/assets/inferDeviceCategory.ts). */
export function ruleSignalParts(signal: string): SignalParts {
  const match = /^(.*?) "(.*)"$/.exec(signal)
  return match
    ? { label: capitalize(match[1]), value: match[2] }
    : { label: capitalize(signal), value: null }
}
