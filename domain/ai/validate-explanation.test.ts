import assert from 'node:assert/strict'
import test from 'node:test'
import {
  checkExplanation,
  citationNumbers,
  textProblem,
  type Explanation,
  type ExplanationRules,
} from './validate-explanation'

const rules: ExplanationRules = {
  controls: ['A.8.5'],
  motives: [
    { id: 'm1', required: true },
    { id: 'm2', required: false },
  ],
  citations: new Set(citationNumbers('Ley 25.326, artículo 9; Resolución 47/2018.')),
}
const motive = (overrides: Partial<Explanation['motivos'][number]> = {}) => ({
  id: 'm1',
  por_que: 'La organización declara un PIN simple.',
  consecuencias: ['Podría ocurrir un acceso indebido.'],
  acciones: ['Activar un segundo factor.'],
  ...overrides,
})
const explain = (motivos = [motive()], resumen = 'Protege el acceso a los equipos.') => ({
  resumen,
  motivos,
})
const problem = (text: string, controls = rules.controls) =>
  textProblem(text, { controls, citations: rules.citations })

test('textProblem: acepta números legítimos', () => {
  for (const text of [
    'La norma ISO 27001 y la ISO/IEC 27002:2022 recomiendan autenticación robusta (A.8.5).',
    'Conviene usar 2FA o MFA en las cuentas con privilegios.',
    'Cambia la contraseña cada 90 días y usa TLS 1.2 o superior.',
    'Revisa el puerto 23 (Telnet) y reemplázalo por SSH en el puerto 22.',
  ])
    assert.equal(problem(text), null, text)
})

test('textProblem: rechaza cifras del motor y cantidades de activos', () => {
  for (const text of [
    'Hay 3 servidores sin copia.',
    'Afecta a 12 equipos de la organización.',
    'La cobertura del 40 indica falta de datos.',
    'Este control tiene prioridad 2.',
    'El índice llega a 11,71 puntos.',
    'Solo se evaluó el 80 % de lo aplicable.',
  ])
    assert.notEqual(problem(text), null, text)
})

test('textProblem: rechaza controles no recibidos y CVE', () => {
  assert.match(problem('Relacionado con A.8.22.')!, /control/)
  assert.match(problem('Ver CVE-2024-1234.')!, /CVE/)
  // A combined key allows both of its parts; the a/b suffix of a ficha is accepted.
  assert.equal(problem('Ver A.8.9 y A.8.20.', ['A.8.9/A.8.20']), null)
  assert.equal(problem('Ver A.8.5a.'), null)
})

test('textProblem: solo cita normas y artículos de la ficha, en cualquier formato', () => {
  for (const text of [
    'La Ley 25.326 pide medidas de seguridad.',
    'Según la ley N° 25326, art. 9, hay un deber de seguridad.',
    'La Resolución 47/2018 recomienda controles de acceso.',
  ])
    assert.equal(problem(text), null, text)
  for (const text of [
    'La Ley 26.388 castiga el acceso indebido.',
    'El artículo 99 de la Ley 25.326 obliga a cifrar.',
    'Lo exige el Decreto 1558/2001.',
  ])
    assert.match(problem(text) ?? '', /norma o un artículo/, text)
})

test('checkExplanation: descarta solo el ítem inválido y recorta a tres', () => {
  const checked = checkExplanation(
    explain([
      motive({
        consecuencias: ['Hay 3 servidores expuestos.', 'Podría perderse información.'],
        acciones: ['Uno.', 'Dos.', 'Tres.', 'Cuatro.'],
      }),
    ]),
    rules
  )
  assert.equal(checked.rejection, null)
  assert.deepEqual(checked.output.motivos[0].consecuencias, ['Podría perderse información.'])
  assert.deepEqual(checked.output.motivos[0].acciones, ['Uno.', 'Dos.', 'Tres.'])
  assert.equal(checked.dropped, 2)
})

test('checkExplanation: ignora motivos no recibidos o repetidos', () => {
  const checked = checkExplanation(
    explain([motive(), motive({ id: 'm1' }), motive({ id: 'm9' })]),
    rules
  )
  assert.equal(checked.rejection, null)
  assert.deepEqual(
    checked.output.motivos.map(item => item.id),
    ['m1']
  )
  assert.equal(checked.dropped, 2)
})

test('checkExplanation: rechaza resumen o «por qué» inválidos y motivos obligatorios sin explicar', () => {
  assert.match(
    checkExplanation(explain([motive()], 'El índice es 4 puntos.'), rules).rejection ?? '',
    /resumen/
  )
  assert.match(
    checkExplanation(explain([motive({ por_que: 'Ver CVE-2024-1.' })]), rules).rejection ?? '',
    /por qué.*m1/
  )
  assert.match(
    checkExplanation(explain([motive({ id: 'm2' })]), rules).rejection ?? '',
    /falta explicar m1/
  )
  assert.match(
    checkExplanation(explain([motive({ acciones: ['Hay 4 equipos.'] })]), rules).rejection ?? '',
    /ninguna acción de m1/
  )
})
