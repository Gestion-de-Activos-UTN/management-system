// Mide la heurística y la IA contra los tipos ya confirmados por personas
// (documentation/planes/capa-llm §2.9). Solo lee: no llama al modelo ni escribe nada.
// Sirve para decidir con datos los umbrales de `likely` de domain/assets/inferDeviceCategory.ts.
// Uso: pnpm ai:asset-accuracy   (con la base levantada; ver COMMANDS.md)
import { getPayload } from 'payload'
import config from '../payload.config'
import { measureAssetAccuracy, type Hits } from '../domain/ai/asset-accuracy'

const payload = await getPayload({ config })
const tally = await measureAssetAccuracy(payload)
const rate = ([hit, miss]: Hits) =>
  hit + miss ? `${((100 * hit) / (hit + miss)).toFixed(1)} % (${hit}/${hit + miss})` : 'sin casos'
console.log(`Activos confirmados: ${tally.confirmed}`)
console.log(`Heurística likely:   ${rate(tally.likely)}`)
console.log(`Heurística possible: ${rate(tally.possible)}`)
console.log(`Heurística unknown:  ${tally.unknown}`)
console.log(`IA:                  ${rate(tally.ai)}`)
process.exit(0)
