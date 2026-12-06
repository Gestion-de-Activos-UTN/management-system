import type { ControlIndex } from '@/domain/risk/deficiency-index'
import { PRIORITY_RANK, maxPriority, type Priority } from '@/domain/risk/priority'
import { byControlKey } from '@/domain/risk/risk-lists'
import type { DeficiencyItemDTO, PendingItemDTO, Subject } from './service'

// «Controles» on the Risk Score page: the two server lists grouped by control, one control shown
// at a time. Pure, so the page groups once per response (useMemo) and tests run without a DOM.

export type ControlGroup = {
  control: ControlIndex
  /** Highest priority among its deficiency items; null when it has none. */
  priority: Priority | null
  deficiencies: DeficiencyItemDTO[]
  /** Only the «control» group: survey pendings live in their own section. */
  pending: PendingItemDTO[]
}

export type ControlFilter = 'deficiencies' | 'pending' | 'all'

/** Highest priority first, then importance, then the natural control order. */
export function groupByControl(
  controls: readonly ControlIndex[],
  deficiencies: readonly DeficiencyItemDTO[],
  pending: readonly PendingItemDTO[]
): ControlGroup[] {
  const groups = new Map<string, ControlGroup>(
    controls.map(control => [
      control.control_key,
      { control, priority: null, deficiencies: [], pending: [] },
    ])
  )
  // Server order within each control is kept: items arrive already ranked (contracts §7).
  for (const item of deficiencies) {
    const group = groups.get(item.control_key)
    if (!group) continue
    group.deficiencies.push(item)
    group.priority = group.priority ? maxPriority(group.priority, item.priority) : item.priority
  }
  for (const item of pending) {
    if (item.group !== 'control') continue
    groups.get(item.control_key)?.pending.push(item)
  }
  const rank = (group: ControlGroup) => (group.priority ? PRIORITY_RANK[group.priority] : -1)
  return [...groups.values()].sort(
    (a, b) =>
      rank(b) - rank(a) ||
      b.control.importance - a.control.importance ||
      byControlKey(a.control.control_key, b.control.control_key)
  )
}

export function filterGroups(groups: readonly ControlGroup[], filter: ControlFilter) {
  if (filter === 'deficiencies') return groups.filter(group => group.deficiencies.length > 0)
  if (filter === 'pending') return groups.filter(group => group.pending.length > 0)
  return [...groups]
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * Who the items reach, never «0 equipos»: an organization or office declaration is named as such,
 * with the assets it reaches.
 */
export function scopeSummary(subjects: readonly Subject[]): string {
  const parts: string[] = []
  const organization = subjects.find(subject => subject.kind === 'organization')
  if (organization && organization.kind === 'organization')
    parts.push(
      organization.affected_assets > 0
        ? `Organización (alcanza ${plural(organization.affected_assets, 'equipo', 'equipos')})`
        : 'Organización'
    )
  const offices = subjects.filter(subject => subject.kind === 'office').length
  if (offices) parts.push(plural(offices, 'oficina', 'oficinas'))
  const assets = subjects.filter(subject => subject.kind === 'asset').length
  if (assets) parts.push(plural(assets, 'equipo', 'equipos'))
  return parts.join(' · ') || '—'
}
