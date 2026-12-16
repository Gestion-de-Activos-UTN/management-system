import assert from 'node:assert/strict'
import test from 'node:test'
import { dailyAiUsage, summarizeAiUsage, summarizeFeedback, type UsageRow } from './usage'

const row = (overrides: Partial<UsageRow>): UsageRow => ({
  organization: 'o1',
  kind: 'control_explanation',
  outcome: 'generated',
  error_code: null,
  tokens_in: 100,
  tokens_out: 50,
  cost: 0.001,
  createdAt: '2026-12-14T10:00:00.000Z',
  ...overrides,
})

test('summarizeAiUsage: totales, detalle por organización y errores por tipo', () => {
  const { total, byOrganization } = summarizeAiUsage([
    row({}),
    row({ kind: 'asset_type', outcome: 'failed', error_code: 'account', cost: 0 }),
    row({ organization: 'o2', outcome: 'failed', error_code: 'validation_failed' }),
    row({ organization: 'o2', outcome: 'failed', error_code: 'validation_failed' }),
  ])
  assert.equal(total.requests, 4)
  assert.equal(total.failed, 3)
  assert.equal(total.tokens_in, 400)
  assert.deepEqual(total.errors, { account: 1, validation_failed: 2 })
  assert.equal(byOrganization.o1.requests, 2)
  assert.equal(byOrganization.o1.cost, 0.001)
  assert.deepEqual(byOrganization.o2.errors, { validation_failed: 2 })
  assert.deepEqual(summarizeAiUsage([]).byOrganization, {})
})

test('dailyAiUsage: un día por período, días sin requests en cero, fuera del período se ignora', () => {
  const now = new Date('2026-12-14T15:00:00.000Z')
  const series = dailyAiUsage(
    [
      row({}),
      row({ outcome: 'failed', cost: 0 }),
      row({ createdAt: '2026-12-12T23:59:00.000Z', cost: 0.002 }),
      row({ createdAt: '2026-12-01T00:00:00.000Z' }),
    ],
    3,
    now
  )
  assert.deepEqual(
    series.map(day => [day.date, day.generated, day.failed]),
    [
      ['2026-12-12', 1, 0],
      ['2026-12-13', 0, 0],
      ['2026-12-14', 1, 1],
    ]
  )
  assert.equal(series[0].cost, 0.002)
})

test('summarizeFeedback: votos y motivos de 👎', () => {
  assert.deepEqual(
    summarizeFeedback([
      { vote: 'up', reason: null },
      { vote: 'down', reason: 'unclear' },
      { vote: 'down', reason: 'unclear' },
      { vote: 'down', reason: 'incorrect' },
    ]),
    { up: 1, down: 3, reasons: { incorrect: 1, unclear: 2, not_applicable: 0 } }
  )
})
