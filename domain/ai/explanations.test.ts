import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveExplanationStatus, explanationViews, quietWait } from './explanations'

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

test('espera: una huella sin cambios conserva su inicio aunque haya recálculos', () => {
  const minute = 60_000
  const first = quietWait(undefined, 'f1', 0, 25 * minute)
  assert.equal(first.ready, false)
  // Recalculated at minute 20 with the same fingerprint: the wait still counts from minute 0.
  assert.equal(quietWait(first.entry, 'f1', 20 * minute, 35 * minute).ready, true)
})

test('espera: una huella nueva reinicia la espera, con tope de 2 h', () => {
  const minute = 60_000
  let entry = quietWait(undefined, 'f1', 0, 10 * minute).entry
  // Changes every 20 min: each change restarts the 30-minute wait…
  for (let at = 20; at < 120; at += 20) {
    const wait = quietWait(entry, `f${at}`, at * minute, (at + 10) * minute)
    assert.equal(wait.ready, false)
    entry = wait.entry
  }
  // …but two hours after the control started waiting it is explained anyway.
  assert.equal(quietWait(entry, 'f120', 120 * minute, 125 * minute).ready, true)
})

const reason = (option: string, priority = 'high') => ({
  list: 'deficiency',
  class: 'deficiency',
  priority,
  reason_code: 'answer',
  adjustments: [],
  source: { kind: 'answer', question_key: 'A.8.13.backup', option_key: option },
})
const stored = {
  resumen: 'El control busca que la información pueda recuperarse.',
  motivos: ['local_only', 'none'].map(option => ({
    motivo: `answer|A.8.13.backup|${option}||`,
    por_que: `Por qué ${option}.`,
    consecuencias: ['Podría perderse información.'],
    acciones: ['Definir un respaldo.'],
  })),
}
const states = {
  'A.8.13': { status: 'current' as const, text: stored, request_id: 'r1' },
  'A.8.2': { status: 'pending' as const },
}
const rowsWith = (...options: string[]) =>
  options.map(option => ({ control_key: 'A.8.13', reasons: [reason(option)] }))

test('vistas: la organización ve todos los motivos con su título y el resumen', () => {
  const views = explanationViews(states, rowsWith('local_only', 'none'), { partialScope: false })
  const view = views['A.8.13']
  assert.equal(view.text?.resumen, stored.resumen)
  assert.equal(view.text?.motivos.length, 2)
  assert.ok(view.text?.motivos.every(motive => motive.titulo.length > 0))
  assert.equal(view.partial, undefined)
  assert.equal(view.request_id, 'r1')
  // A control without deficiencies in the scope is not sent at all.
  assert.equal(views['A.8.2'], undefined)
})

test('vistas: una oficina recibe solo sus motivos, sin el resumen', () => {
  const view = explanationViews(states, rowsWith('none'), { partialScope: true })['A.8.13']
  assert.deepEqual(
    view.text?.motivos.map(motive => motive.motivo),
    ['answer|A.8.13.backup|none||']
  )
  assert.equal(view.text?.resumen, undefined)
  assert.equal(view.partial, true)
  // All of the motives: the summary stays.
  const whole = explanationViews(states, rowsWith('local_only', 'none'), { partialScope: true })
  assert.equal(whole['A.8.13'].text?.resumen, stored.resumen)
})

test('vistas: sin motivos en común no hay texto de IA', () => {
  const view = explanationViews(states, rowsWith('cloud_only'), { partialScope: true })['A.8.13']
  assert.deepEqual(view, { status: 'unavailable' })
})

test('vistas: un texto viejo sin motivos en común está en preparación, si el alcance lista el control', () => {
  const stale = { 'A.8.13': { ...states['A.8.13'], status: 'stale' as const } }
  const status = (priority: string) =>
    explanationViews(
      stale,
      [{ control_key: 'A.8.13', reasons: [reason('personal_cloud', priority)] }],
      { partialScope: false }
    )['A.8.13']
  assert.deepEqual(status('medium'), { status: 'pending' })
  // Low only: never listed, so no explanation is on its way for it.
  assert.deepEqual(status('low'), { status: 'unavailable' })
})
