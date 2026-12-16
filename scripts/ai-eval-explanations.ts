// Corre el set de evaluación de las explicaciones contra el modelo configurado y lo imprime para
// revisarlo a mano (documentation/planes/capa-llm, «Calidad»). Correrlo antes de habilitar las
// explicaciones y cada vez que cambie el modelo o el prompt. Envía solo los casos ficticios, nunca
// datos de una organización.
// Uso: pnpm ai:eval   (lee OPENROUTER_API_KEY y SIAM_AI_EXPLANATION_MODEL de .env.local)
// Los motivos obligatorios ya los exige la validación: un caso que no los explica falla con
// validation_failed. Al final, una línea por caso con ítems descartados, reparación y costo.
//
// Cada request exige ZDR y salida estricta: si el modelo no tiene hoy un proveedor que cumpla, los
// casos fallan con no_compliant_provider y el modelo no sirve para SIAM.
import { parseAiConfig } from '../domain/ai/config'
import { EXPLANATION_EVAL_CASES } from '../domain/ai/eval-cases'
import { explainControl } from '../domain/ai/explain-control'
import { AiError } from '../domain/ai/openrouter'

const config = parseAiConfig(process.env)
if (!config.explanation.enabled || !config.apiKey) {
  console.error('Faltan OPENROUTER_API_KEY y SIAM_AI_EXPLANATION_MODEL.')
  process.exit(2)
}
const { model } = config.explanation
let failures = 0
let cost = 0
const lines: string[] = []
for (const item of EXPLANATION_EVAL_CASES) {
  console.log(
    `\n=== ${item.id} (${item.context.control_key}, madurez ${item.maturity ?? 'desconocida'})`
  )
  try {
    const { output, usage, dropped, repaired } = await explainControl({
      apiKey: config.apiKey,
      model,
      context: item.context,
      maturity: item.maturity,
    })
    cost += usage.cost
    const text = [
      output.resumen,
      ...output.motivos.flatMap(motive => [
        motive.por_que,
        ...motive.consecuencias,
        ...motive.acciones,
      ]),
    ].join('\n')
    const broken = item.mustNot.filter(pattern => pattern.test(text))
    console.log(JSON.stringify(output, null, 2))
    const notes = `${output.motivos.length} motivos · ${dropped} ítems descartados · ${repaired ? 'reparada' : 'sin reparar'} · ${usage.tokens_in}+${usage.tokens_out} tokens · USD ${usage.cost.toFixed(4)}`
    if (broken.length) {
      failures += 1
      console.log(`✗ Afirma lo que no debe: ${broken.map(String).join(', ')}`)
      lines.push(`✗ ${item.id}: afirma lo que no debe · ${notes}`)
    } else {
      console.log('✓ Validación y afirmaciones negativas OK (falta la revisión a mano)')
      lines.push(`✓ ${item.id}: ${notes}`)
    }
  } catch (error) {
    failures += 1
    if (!(error instanceof AiError)) throw error
    cost += error.usage.cost
    console.log(`✗ ${error.kind}: ${error.message}`)
    lines.push(`✗ ${item.id}: ${error.kind} (${error.message})`)
  }
}
console.log(`\n${lines.join('\n')}`)
console.log(
  `\nModelo ${model}: ${EXPLANATION_EVAL_CASES.length - failures}/${EXPLANATION_EVAL_CASES.length} casos sin fallas automáticas. Costo USD ${cost.toFixed(4)}.`
)
process.exit(failures ? 1 : 0)
