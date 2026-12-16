import assert from 'node:assert/strict'
import test from 'node:test'
import type { AiRequest } from '@/app/types/payload-types'
import { activeKeyFailure } from './ai-requests'

const row = (
  kind: AiRequest['kind'],
  hour: number,
  error_code: AiRequest['error_code'] = null
) => ({ kind, error_code, createdAt: new Date(Date.UTC(2026, 11, 16, hour)).toISOString() })

test('activeKeyFailure: una respuesta posterior de cualquier uso prueba que la key funciona', () => {
  const failure = row('control_explanation', 9, 'account')
  assert.equal(activeKeyFailure([failure]), failure)
  assert.equal(activeKeyFailure([failure, row('asset_type', 8)]), failure)
  assert.equal(activeKeyFailure([failure, row('asset_type', 10)]), null)
  // A rejected answer is still an answer.
  assert.equal(activeKeyFailure([failure, row('asset_type', 10, 'validation_failed')]), null)
})

test('activeKeyFailure: la falla de un modelo no la resuelve el otro uso', () => {
  const failure = row('control_explanation', 9, 'no_compliant_provider')
  assert.equal(activeKeyFailure([failure, row('asset_type', 10)]), failure)
})

test('activeKeyFailure: sin fallas o sin pedidos no hay nada; con dos, la más reciente', () => {
  assert.equal(activeKeyFailure([]), null)
  assert.equal(activeKeyFailure([row('control_explanation', 9), row('asset_type', 10)]), null)
  const latest = row('asset_type', 10, 'account')
  assert.equal(activeKeyFailure([row('control_explanation', 9, 'account'), latest]), latest)
})
