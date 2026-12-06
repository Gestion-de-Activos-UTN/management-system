import assert from 'node:assert/strict'
import test from 'node:test'
import { RISK_CONTROLS_V2 } from '@/domain/risk/catalog-v2'
import { listedPriority } from '@/domain/risk/priority'
import { EXPLANATION_EVAL_CASES } from './eval-cases'
import { explanationPrompt } from './explain-control'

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
  assert.match(system, /Ficha del control A\.8\.2/)
  assert.match(system, /nunca supongas "Avanzado"/)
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
