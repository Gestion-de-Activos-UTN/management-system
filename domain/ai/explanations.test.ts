import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveExplanationStatus } from './explanations'

const now = new Date('2026-12-06T12:00:00.000Z')
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString()
const row = (overrides: Record<string, unknown>) =>
  ({
    control_key: 'A.8.13',
    fingerprint: 'f1',
    outcome: 'generated',
    error_code: null,
    output: { resumen: 'x' },
    createdAt: hoursAgo(1),
    ...overrides,
  }) as never

const derive = (matching: never[], latestGenerated: never | null = null, enabled = true) =>
  deriveExplanationStatus({ enabled, fingerprint: 'f1', matching, latestGenerated, now }).status

test('estado: apagado, vigente, desactualizado y pendiente', () => {
  assert.equal(derive([row({})], null, false), 'unavailable')
  assert.equal(derive([row({})]), 'current')
  assert.equal(derive([], row({ fingerprint: 'f0' })), 'stale')
  assert.equal(derive([]), 'pending')
})

test('estado: un fallo de contenido reciente es unavailable, nunca pending ni stale', () => {
  const failed = row({ outcome: 'failed', error_code: 'validation_failed' })
  assert.equal(derive([failed]), 'unavailable')
  assert.equal(derive([failed], row({ fingerprint: 'f0' })), 'unavailable')
})

test('estado: pasadas las 24 h o con fallo transitorio, el estado no cambia', () => {
  assert.equal(
    derive([row({ outcome: 'failed', error_code: 'invalid_output', createdAt: hoursAgo(25) })]),
    'pending'
  )
  assert.equal(derive([row({ outcome: 'failed', error_code: 'rate_limited' })]), 'pending')
  assert.equal(
    derive(
      [row({ outcome: 'failed', error_code: 'no_compliant_provider' })],
      row({ fingerprint: 'f0' })
    ),
    'stale'
  )
})

test('estado: sin crédito o key inválida es unavailable 1 h, después vuelve a pending', () => {
  assert.equal(
    derive([row({ outcome: 'failed', error_code: 'account', createdAt: hoursAgo(0.5) })]),
    'unavailable'
  )
  assert.equal(
    derive([row({ outcome: 'failed', error_code: 'account', createdAt: hoursAgo(2) })]),
    'pending'
  )
})
