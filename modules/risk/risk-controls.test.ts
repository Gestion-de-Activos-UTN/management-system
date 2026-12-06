import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ControlIndex } from '@/domain/risk/deficiency-index'
import { filterGroups, groupByControl, scopeSummary } from './risk-controls'
import type { DeficiencyItemDTO, PendingItemDTO, Subject } from './service'

const control = (control_key: string, importance: number): ControlIndex => ({
  control_key,
  importance,
  deficiency: 0.5,
  coverage: 1,
  evaluated_pairs: 1,
  pending_pairs: 0,
  warning: false,
})

const asset = (key: string): Subject => ({
  kind: 'asset',
  asset_key: `manual:${key}`,
  asset_label: key,
  criticality: 'high',
})

const deficiency = (
  control_key: string,
  priority: DeficiencyItemDTO['priority'],
  key = control_key
): DeficiencyItemDTO => ({
  key,
  control_key,
  priority,
  subject: asset(key),
  compliance: 0,
  status: 'non_compliant',
  reasons: [],
})

const pending = (control_key: string, group: PendingItemDTO['group']): PendingItemDTO => ({
  key: `${control_key}|p`,
  group,
  control_key,
  importance: null,
  subject: asset('p'),
  reasons: [],
})

describe('groupByControl', () => {
  it('orders by highest priority, then importance, then control key', () => {
    const groups = groupByControl(
      [control('A.8.2', 8), control('A.5.15', 4), control('A.8.13', 8), control('A.8.9', 2)],
      [
        deficiency('A.5.15', 'medium', 'x'),
        deficiency('A.5.15', 'critical', 'y'),
        deficiency('A.8.2', 'high'),
        deficiency('A.8.13', 'high'),
      ],
      []
    )
    assert.deepEqual(
      groups.map(group => [group.control.control_key, group.priority]),
      [
        ['A.5.15', 'critical'],
        ['A.8.2', 'high'],
        ['A.8.13', 'high'],
        ['A.8.9', null],
      ]
    )
    // Server order inside a control is kept.
    assert.deepEqual(
      groups[0].deficiencies.map(item => item.key),
      ['x', 'y']
    )
  })

  it('keeps survey pendings out of the controls', () => {
    const [group] = groupByControl(
      [control('A.5.9', 4)],
      [],
      [pending('A.5.9', 'survey'), pending('A.5.9', 'control')]
    )
    assert.equal(group.pending.length, 1)
    assert.equal(group.pending[0].group, 'control')
  })

  it('filters by deficiencies, missing information or all', () => {
    const groups = groupByControl(
      [control('A.8.2', 8), control('A.8.13', 4), control('A.8.9', 2)],
      [deficiency('A.8.2', 'high')],
      [pending('A.8.13', 'control')]
    )
    const keys = (filter: Parameters<typeof filterGroups>[1]) =>
      filterGroups(groups, filter).map(group => group.control.control_key)
    assert.deepEqual(keys('deficiencies'), ['A.8.2'])
    assert.deepEqual(keys('pending'), ['A.8.13'])
    assert.deepEqual(keys('all'), ['A.8.2', 'A.8.13', 'A.8.9'])
  })
})

describe('scopeSummary', () => {
  const organization = (affected_assets: number): Subject => ({
    kind: 'organization',
    id: 'org',
    label: 'Acme',
    affected_assets,
    assets: [],
  })
  const office = (id: string): Subject => ({
    kind: 'office',
    id,
    label: id,
    affected_assets: 3,
    assets: [],
  })

  it('counts assets', () => {
    assert.equal(scopeSummary([asset('a')]), '1 equipo')
    assert.equal(scopeSummary([asset('a'), asset('b')]), '2 equipos')
  })

  it('names an organization declaration instead of saying 0 equipos', () => {
    assert.equal(scopeSummary([organization(21)]), 'Organización (alcanza 21 equipos)')
    assert.equal(scopeSummary([organization(0)]), 'Organización')
  })

  it('combines organization, offices and assets', () => {
    assert.equal(
      scopeSummary([asset('a'), office('o1'), organization(1), office('o2')]),
      'Organización (alcanza 1 equipo) · 2 oficinas · 1 equipo'
    )
  })

  it('never says 0 equipos', () => {
    assert.equal(scopeSummary([]), '—')
    assert.doesNotMatch(scopeSummary([organization(0), office('o')]), /\b0 equipos/)
  })
})
