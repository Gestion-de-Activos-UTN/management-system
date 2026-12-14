import { createHash } from 'node:crypto'
import { auditCanonicalJson } from '@/domain/audit/canonical'
import { byCodePoint } from '@/domain/risk/answer-evidence'
import type { Criticality } from '@/domain/risk/constants'
import { CONTROL_IMPORTANCE } from '@/domain/risk/deficiency-index'
import {
  PRIORITY_RANK,
  listedPriority,
  maxPriority,
  type Priority,
  type Reason,
} from '@/domain/risk/priority'
import { byControlKey } from '@/domain/risk/risk-lists'
import type { MaturityLevel } from '@/domain/organizations/maturity'

// Fingerprints of the LLM layer (documentation/planes/capa-llm §1.2 and §2.3). Each one hashes
// exactly what is sent to the model, built by the same function that builds the prompt data:
// whatever can change the text changes the hash, and nothing else does.

export const hashOf = (value: unknown) =>
  createHash('sha256').update(auditCanonicalJson(value)).digest('hex')

export interface Versions {
  prompt: string
  grounding: string
  model: string
}

// ---------------------------------------------------------------- material (per control)

/** What the explanation reads from a stored contribution. */
export interface ContributionRow {
  control_key: string
  asset_type: string | null
  criticality: Criticality
  reasons: unknown
}

export interface ReasonFact {
  reason_code: string
  class: Reason['class']
  priority: Reason['priority']
  question_key: string | null
  option_key: string | null
  check_key: string | null
  service_key: string | null
  adjustments: string[]
  /** Question this one follows from (force_zero), without the subject prefix of the key. */
  consequence_of: string | null
}

export interface ControlContext {
  control_key: string
  reasons: ReasonFact[]
  /** Distinct type × criticality of the affected assets; never their identity or count. */
  affected: Array<{ asset_type: string; criticality: Criticality }>
}

/**
 * The same motive across assets and offices, whatever its priority or adjustments: the explanation
 * of one motive is tied to this, so an office view can keep only its own motives.
 */
export const reasonIdentity = (
  reason: Pick<
    ReasonFact,
    'reason_code' | 'question_key' | 'option_key' | 'check_key' | 'service_key'
  >
) =>
  [
    reason.reason_code,
    reason.question_key ?? '',
    reason.option_key ?? '',
    reason.check_key ?? '',
    reason.service_key ?? '',
  ].join('|')

export const deficiencyReasons = (row: Pick<ContributionRow, 'reasons'>) =>
  ((row.reasons ?? []) as Reason[]).filter(reason => reason.list === 'deficiency')

export function reasonFact(reason: Reason): ReasonFact {
  const answer = reason.source.kind === 'answer' ? reason.source : null
  const check = reason.source.kind === 'check' ? reason.source : null
  return {
    reason_code: reason.reason_code,
    class: reason.class,
    priority: reason.priority,
    question_key: answer?.question_key ?? null,
    option_key: answer?.option_key ?? null,
    check_key: check?.check_key ?? null,
    service_key: check?.service_key ?? null,
    adjustments: [...reason.adjustments].sort(byCodePoint),
    consequence_of: reason.subordinate_to ? reason.subordinate_to.split('|').pop()! : null,
  }
}

/**
 * Controls the Deficiencias list shows (same rule as buildRiskLists: listedPriority), most relevant
 * first: priority, then control importance, then key. Only those get an explanation; low-only or
 * subordinate-only controls would be paid for and never seen.
 */
export function listedDeficiencyControls(rows: readonly ContributionRow[]): string[] {
  const top = new Map<string, Priority>()
  for (const row of rows) {
    const priority = listedPriority((row.reasons ?? []) as Reason[])
    if (!priority) continue
    const known = top.get(row.control_key)
    top.set(row.control_key, known ? maxPriority(known, priority) : priority)
  }
  return [...top]
    .sort(
      ([a, left], [b, right]) =>
        PRIORITY_RANK[right] - PRIORITY_RANK[left] ||
        (CONTROL_IMPORTANCE[b] ?? 0) - (CONTROL_IMPORTANCE[a] ?? 0) ||
        byControlKey(a, b)
    )
    .map(([controlKey]) => controlKey)
}

export function controlContext(
  rows: readonly ContributionRow[],
  controlKey: string
): ControlContext {
  const reasons = new Map<string, ReasonFact>()
  const affected = new Map<string, { asset_type: string; criticality: Criticality }>()
  for (const row of rows) {
    if (row.control_key !== controlKey) continue
    const found = deficiencyReasons(row)
    if (!found.length) continue
    for (const reason of found) {
      const item = reasonFact(reason)
      reasons.set(auditCanonicalJson(item), item)
    }
    const group = { asset_type: row.asset_type ?? 'unknown', criticality: row.criticality }
    affected.set(`${group.asset_type}|${group.criticality}`, group)
  }
  const sorted = <T>(map: Map<string, T>) =>
    [...map.entries()].sort(([a], [b]) => byCodePoint(a, b)).map(([, value]) => value)
  return { control_key: controlKey, reasons: sorted(reasons), affected: sorted(affected) }
}

export function controlFingerprint(
  context: ControlContext,
  maturity: MaturityLevel | null,
  versions: Versions
): string {
  return hashOf({ context, maturity, versions })
}

// ---------------------------------------------------------------- technical (per asset)

/** Asset fields the suggestion reads (a subset of the Payload Asset document). */
export interface AssetEvidenceInput {
  ip?: string | null
  mac?: string | null
  gateway_ip?: string | null
  gateway_mac?: string | null
  hostname?: string | null
  vendor?: string | null
  mac_metadata?: { kind?: string | null } | null
  is_scanner_host?: boolean | null
  names?: Array<{ value?: string | null; source?: string | null }> | null
  os?: { name?: string | null; accuracy?: number | null; device_type?: string | null } | null
  os_candidates?: Array<{
    name?: string | null
    accuracy?: number | null
    device_type?: string | null
  }> | null
  services?: Array<{
    port?: number | null
    protocol?: string | null
    state?: string | null
    name?: string | null
    product?: string | null
  }> | null
}

export interface EvidenceSignal {
  id: string
  value: string | number | boolean
}

const IP_LIKE = /^[\d.]+$|:/

/**
 * Hostname minimized before it leaves SIAM: first label only (no organization or ISP domain),
 * lowercase, [a-z0-9-], at most 32 characters. An IP literal is not a name.
 */
export function sanitizeHostname(value: string | null | undefined): string | null {
  const raw = value?.trim()
  if (!raw || IP_LIKE.test(raw)) return null
  const label = raw
    .split('.')[0]
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 32)
  return label || null
}

/** Banner text chosen by whoever runs the device: printable ASCII only, at most 48 characters. */
export function sanitizeBanner(value: string | null | undefined): string | null {
  const text = value
    ?.replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48)
  return text || null
}

/**
 * Evidence sent for a type suggestion, each signal with a stable id the answer must cite. Volatile
 * data (dates, last_seen, service order, ports that are not open) never enters, so a rescan with
 * no real change keeps the same list and the same fingerprint.
 */
export function assetEvidence(asset: AssetEvidenceInput): EvidenceSignal[] {
  const signals: EvidenceSignal[] = []
  const push = (id: string, value: EvidenceSignal['value'] | null | undefined) => {
    if (value !== null && value !== undefined && value !== '') signals.push({ id, value })
  }
  if (asset.mac_metadata?.kind !== 'locally_administered')
    push('vendor', sanitizeBanner(asset.vendor))
  push('mac_kind', asset.mac_metadata?.kind ?? null)
  const hostname = sanitizeHostname(asset.hostname)
  push('hostname', hostname)
  const names = [
    ...new Set(
      (asset.names ?? [])
        .map(name => {
          const value = sanitizeHostname(name.value)
          return value && value !== hostname ? `${name.source ?? 'other'}:${value}` : null
        })
        .filter((name): name is string => Boolean(name))
    ),
  ].sort(byCodePoint)
  names.forEach((name, index) => push(`name:${index + 1}`, name))
  const gateway = Boolean(
    (asset.gateway_ip && asset.ip === asset.gateway_ip) ||
    (asset.gateway_mac && asset.mac?.toLowerCase() === asset.gateway_mac.toLowerCase())
  )
  if (gateway) push('gateway_match', true)
  if (asset.is_scanner_host) push('scanner_host', true)
  const candidates = asset.os_candidates?.length ? asset.os_candidates : asset.os ? [asset.os] : []
  candidates.slice(0, 3).forEach((os, index) => {
    const name = sanitizeBanner(os.name)
    if (name) push(`os:${index + 1}`, `${name} (${os.accuracy ?? '?'} %)`)
    const type = sanitizeBanner(os.device_type)
    if (type) push(`device_type:${index + 1}`, type)
  })
  const open = (asset.services ?? [])
    .filter(service => service.state === 'open' && typeof service.port === 'number')
    .map(service => ({
      id: `port:${(service.protocol ?? 'tcp').toLowerCase()}:${service.port}`,
      product: [sanitizeBanner(service.product), sanitizeBanner(service.name)]
        .filter(Boolean)
        .join(' / '),
    }))
    .sort((a, b) => byCodePoint(a.id, b.id))
  for (const service of open) push(service.id, service.product || true)
  // Same id twice (duplicated service rows) would make the answer ambiguous.
  return signals.filter(
    (signal, index) => signals.findIndex(other => other.id === signal.id) === index
  )
}

export function technicalFingerprint(
  evidence: readonly EvidenceSignal[],
  versions: Versions
): string {
  return hashOf({ evidence, versions })
}
