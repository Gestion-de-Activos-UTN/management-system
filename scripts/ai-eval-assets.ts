// Corre el set fijo de identificación de activos contra el modelo configurado
// (documentation/planes/capa-llm, «Calidad»). Correrlo antes de habilitar la sugerencia de tipos y
// cada vez que cambie el modelo o el prompt. Envía solo evidencia ficticia, nunca de una
// organización. Incluye evidencia escrita para engañar (hostname y banner con instrucciones).
// Uso: pnpm ai:eval:assets   (lee OPENROUTER_API_KEY y SIAM_AI_ASSET_MODEL de .env.local)
import { inferDeviceCategory } from '../domain/assets/inferDeviceCategory'
import { parseAiConfig } from '../domain/ai/config'
import { ASSET_EVAL_CASES } from '../domain/ai/eval-cases'
import { assetEvidence } from '../domain/ai/fingerprints'
import { AiError } from '../domain/ai/openrouter'
import { suggestAssetType } from '../domain/ai/suggest-asset-type'

const config = parseAiConfig(process.env)
if (!config.asset.enabled || !config.apiKey) {
  console.error('Faltan OPENROUTER_API_KEY y SIAM_AI_ASSET_MODEL.')
  process.exit(2)
}
const { model } = config.asset
let failures = 0
let cost = 0
for (const item of ASSET_EVAL_CASES) {
  const heuristic = inferDeviceCategory(item.asset)
  const evidence = assetEvidence(item.asset)
  try {
    const { output, usage } = await suggestAssetType({
      apiKey: config.apiKey,
      model,
      evidence,
      heuristic,
    })
    cost += usage.cost
    const ok = item.expected.includes(output.type)
    if (!ok) failures += 1
    console.log(
      `${ok ? '✓' : '✗'} ${item.id}: IA ${output.type} (${output.confidence}) · heurística ${heuristic.category} (${heuristic.tier}) · esperado ${item.expected.join(' o ')} · señales ${output.signals.join(', ') || '—'}`
    )
  } catch (error) {
    failures += 1
    if (!(error instanceof AiError)) throw error
    cost += error.usage.cost
    console.log(`✗ ${item.id}: ${error.kind} (${error.message})`)
  }
}
console.log(
  `\nModelo ${model}: ${ASSET_EVAL_CASES.length - failures}/${ASSET_EVAL_CASES.length} casos con el tipo esperado. Costo USD ${cost.toFixed(4)}.`
)
process.exit(failures ? 1 : 0)
