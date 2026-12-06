import assert from 'node:assert/strict'
import test from 'node:test'
import { validateExplanation, type Explanation } from './validate-explanation'

const allowed = { controls: ['A.8.5'] }
const explain = (text: string): Explanation => ({
  resumen: 'Resumen.',
  por_que: text,
  consecuencias: ['Podría ocurrir un acceso indebido.'],
  acciones: ['Activar un segundo factor.'],
})
const check = (text: string, controls = allowed) => validateExplanation(explain(text), controls)

test('validateExplanation: acepta números legítimos', () => {
  for (const text of [
    'La norma ISO 27001 y la ISO/IEC 27002:2022 recomiendan autenticación robusta (A.8.5).',
    'Conviene usar 2FA o MFA en las cuentas con privilegios.',
    'Cambia la contraseña cada 90 días y usa TLS 1.2 o superior.',
    'Revisa el puerto 23 (Telnet) y reemplázalo por SSH en el puerto 22.',
  ])
    assert.equal(check(text), null, text)
})

test('validateExplanation: rechaza cifras del motor y cantidades de activos', () => {
  for (const text of [
    'Hay 3 servidores sin copia.',
    'Afecta a 12 equipos de la organización.',
    'La cobertura del 40 indica falta de datos.',
    'Este control tiene prioridad 2.',
    'El índice llega a 11,71 puntos.',
    'Solo se evaluó el 80 % de lo aplicable.',
  ])
    assert.notEqual(check(text), null, text)
})

test('validateExplanation: rechaza controles no recibidos y CVE', () => {
  assert.match(check('Relacionado con A.8.22.')!, /control/)
  assert.match(check('Ver CVE-2024-1234.')!, /CVE/)
  // A combined key allows both of its parts; the a/b suffix of a ficha is accepted.
  assert.equal(check('Ver A.8.9 y A.8.20.', { controls: ['A.8.9/A.8.20'] }), null)
  assert.equal(check('Ver A.8.5a.'), null)
})
