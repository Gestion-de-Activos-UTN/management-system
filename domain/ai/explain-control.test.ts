import assert from 'node:assert/strict'
import test from 'node:test'
import { RISK_CONTROLS_V2 } from '@/domain/risk/catalog-v2'
import { listedPriority } from '@/domain/risk/priority'
import { EXPLANATION_EVAL_CASES } from './eval-cases'
import { explanationPrompt, groundingCitations, promptMotives } from './explain-control'
import { reasonIdentity } from './fingerprints'

test('explanationPrompt: el bloque de datos solo trae lo que hashea la huella', () => {
  const [item] = EXPLANATION_EVAL_CASES
  const { system, user } = explanationPrompt(item.context, null)
  const data = JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('}') + 1))
  assert.deepEqual(Object.keys(data).sort(), [
    'control',
    'equipos_afectados',
    'motivos',
    'nivel_madurez',
  ])
  assert.equal(data.nivel_madurez, 'Desconocido')
  assert.equal(data.motivos[0].motivo, 'Respuesta: Clave genérica o predeterminada')
  assert.equal(data.motivos[0].id, 'm1')
  assert.equal(data.motivos[0].obligatorio, true)
  assert.match(system, /Ficha del control A\.8\.2/)
  assert.match(system, /nunca supongas "Avanzado"/)
  assert.match(system, /sin voseo ni tuteo/)
})

test('eval-cases: cada caso usa un control del catálogo y arma su prompt', () => {
  const keys = new Set<string>(RISK_CONTROLS_V2.map(control => control.key))
  for (const item of EXPLANATION_EVAL_CASES) {
    assert.ok(keys.has(item.context.control_key), item.id)
    assert.doesNotMatch(explanationPrompt(item.context, item.maturity).system, /Sin ficha/)
  }
})

test('eval-cases: cada caso llega a Deficiencias, el único lugar con explicación', () => {
  // The context only carries deficiency-list reasons; consequence_of marks a subordinate one.
  for (const item of EXPLANATION_EVAL_CASES) {
    const reasons = item.context.reasons.map(reason => ({
      list: 'deficiency' as const,
      priority: reason.priority,
      subordinate_to: reason.consequence_of ?? undefined,
    }))
    assert.ok(listedPriority(reasons), item.id)
  }
})

test('promptMotives: agrupa por identidad con la prioridad mayor y marca los obligatorios', () => {
  const pin = EXPLANATION_EVAL_CASES.find(item => item.context.control_key === 'A.8.5')!
  const base = pin.context.reasons[0]
  const motives = promptMotives({
    ...pin.context,
    reasons: [
      { ...base, priority: 'medium', adjustments: ['b'] },
      { ...base, priority: 'high', adjustments: ['a'] },
      { ...pin.context.reasons[1] },
    ],
  })
  assert.equal(motives.length, 2)
  assert.equal(motives[0].id, 'm1')
  assert.equal(motives[0].identity, reasonIdentity(base))
  assert.equal(motives[0].fact.priority, 'high')
  assert.deepEqual(motives[0].fact.adjustments, ['a', 'b'])
  assert.equal(motives[0].required, true)
  // Low only: optional.
  assert.equal(motives[1].required, false)
})

test('promptMotives: un motivo subordinado no es obligatorio', () => {
  const item = EXPLANATION_EVAL_CASES.find(entry => entry.id.startsWith('B.2'))!
  const motives = promptMotives(item.context)
  assert.deepEqual(
    motives.map(motive => motive.required),
    [true, false]
  )
})

test('groundingCitations: hoy el grounding no cita normas argentinas', () => {
  // The «Marco Legal Argentino» bullet was dropped when the fichas moved to engine v3: until it
  // returns, any law cited by the model is discarded by the validation.
  assert.equal(groundingCitations('A.8.13').has('25326'), false)
})
