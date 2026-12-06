// Mide la heurística y la IA contra los tipos ya confirmados por personas
// (documentation/planes/capa-llm §2.9). Solo lee: no llama al modelo ni escribe nada.
// Sirve para decidir con datos los umbrales de `likely` de domain/assets/inferDeviceCategory.ts.
// Uso: pnpm ai:asset-accuracy   (con la base levantada; ver COMMANDS.md)
import { getPayload } from 'payload'
import config from '../payload.config'
import { inferDeviceCategory } from '../domain/assets/inferDeviceCategory'

const payload = await getPayload({ config })
const confirmed = (
  await payload.find({
    collection: 'assets',
    overrideAccess: true,
    depth: 0,
    pagination: false,
    where: { identification_status: { equals: 'confirmed' }, confirmed_type: { exists: true } },
  })
).docs
const suggestions = (
  await payload.find({
    collection: 'ai-requests',
    overrideAccess: true,
    depth: 0,
    pagination: false,
    sort: '-createdAt',
    where: { kind: { equals: 'asset_type' }, outcome: { equals: 'generated' } },
    select: { asset: true, suggested_type: true },
  })
).docs
// Latest suggestion per asset: the one a person saw before confirming.
const ai = new Map<string, string>()
for (const row of suggestions)
  if (!ai.has(String(row.asset))) ai.set(String(row.asset), String(row.suggested_type))

const tally = { total: 0, likely: [0, 0], possible: [0, 0], unknown: 0, ai: [0, 0] }
for (const asset of confirmed) {
  tally.total += 1
  const inference = inferDeviceCategory(asset)
  if (inference.tier === 'unknown') tally.unknown += 1
  else tally[inference.tier][inference.category === asset.confirmed_type ? 0 : 1] += 1
  const suggested = ai.get(String(asset.id))
  if (suggested) tally.ai[suggested === asset.confirmed_type ? 0 : 1] += 1
}
const rate = ([hit, miss]: number[]) =>
  hit + miss ? `${((100 * hit) / (hit + miss)).toFixed(1)} % (${hit}/${hit + miss})` : 'sin casos'
console.log(`Activos confirmados: ${tally.total}`)
console.log(`Heurística likely:   ${rate(tally.likely)}`)
console.log(`Heurística possible: ${rate(tally.possible)}`)
console.log(`Heurística unknown:  ${tally.unknown}`)
console.log(`IA:                  ${rate(tally.ai)}`)
process.exit(0)
