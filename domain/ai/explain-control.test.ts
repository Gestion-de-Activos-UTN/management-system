import assert from 'node:assert/strict'
import test from 'node:test'
import { RISK_CONTROLS_V2 } from '@/domain/risk/catalog-v2'
import { listedPriority } from '@/domain/risk/priority'
import { EXPLANATION_EVAL_CASES } from './eval-cases'
import {
  MAX_PROMPT_MOTIVES,
  explanationPrompt,
  groundingCitations,
  promptMotives,
} from './explain-control'
import { reasonIdentity } from './fingerprints'
import { ExplanationSchema, checkExplanation } from './validate-explanation'

test('explanationPrompt: el bloque de datos solo trae lo que hashea la huella', () => {
  const [item] = EXPLANATION_EVAL_CASES
  const { system, user } = explanationPrompt(item.context, null)
  const data = JSON.parse(user.slice(user.indexOf('{'), user.lastIndexOf('}') + 1))
  // Nothing about the assets: the text is shown in every office that shares the motive.
  assert.deepEqual(Object.keys(data).sort(), ['control', 'motivos', 'nivel_madurez'])
  assert.deepEqual(Object.keys(data.motivos[0]).sort(), [
    'clase',
    'consecuencia_de',
    'detalle',
    'id',
    'motivo',
    'obligatorio',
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
      { ...base, priority: 'medium' },
      { ...base, priority: 'high' },
      { ...pin.context.reasons[1] },
    ],
  })
  assert.equal(motives.length, 2)
  assert.equal(motives[0].id, 'm1')
  assert.equal(motives[0].identity, reasonIdentity(base))
  assert.equal(motives[0].fact.priority, 'high')
  assert.equal(motives[0].required, true)
  // Low only: optional.
  assert.equal(motives[1].required, false)
})

test('promptMotives: con muchos motivos envía un tope, primero los obligatorios, y se puede responder', () => {
  const service = EXPLANATION_EVAL_CASES.find(item => item.id.startsWith('B.3'))!.context.reasons[0]
  const at = (port: number, priority: 'low' | 'medium' | 'high') => ({
    ...service,
    service_key: `tcp:${port}`,
    priority,
  })
  const many = Array.from({ length: 25 }, (_, index) => at(1000 + index, 'high'))
  const motives = promptMotives({ control_key: 'A.8.21', reasons: many })
  assert.equal(motives.length, MAX_PROMPT_MOTIVES)
  const answer = ExplanationSchema.parse({
    resumen: 'Protege los servicios de red.',
    motivos: motives.map(({ id }) => ({
      id,
      por_que: 'El servicio no está permitido.',
      consecuencias: ['Podría usarse de forma indebida.'],
      acciones: ['Desactivar el servicio.'],
    })),
  })
  const rules = { controls: ['A.8.21'], motives, citations: new Set<string>() }
  assert.equal(checkExplanation(answer, rules).rejection, null)

  // Low ones come first by identity, but never push a required one out.
  const mixed = promptMotives({
    control_key: 'A.8.21',
    reasons: [...many.map(reason => ({ ...reason, priority: 'low' as const })), at(9000, 'medium')],
  })
  assert.equal(mixed.length, MAX_PROMPT_MOTIVES)
  assert.deepEqual(
    mixed.filter(motive => motive.required).map(motive => motive.fact.service_key),
    ['tcp:9000']
  )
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
