import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeAiUsage, type UsageRow } from './usage'

const row = (overrides: Partial<UsageRow>): UsageRow => ({
  organization: 'o1',
  kind: 'control_explanation',
  outcome: 'generated',
  error_code: null,
  tokens_in: 100,
  tokens_out: 50,
  cost: 0.001,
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
