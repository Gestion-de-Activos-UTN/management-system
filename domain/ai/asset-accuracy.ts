import type { Payload, PayloadRequest } from 'payload'
import type { Asset } from '@/app/types/payload-types'
import { inferDeviceCategory } from '@/domain/assets/inferDeviceCategory'

// Heuristic and AI accuracy against the types people already confirmed (documentation/planes/capa-llm
// §2.9). Read-only: used by `pnpm ai:asset-accuracy` and the platform «IA» summary.
// ponytail: loads every confirmed asset of the platform; paginate if the platform ever grows.

/** [hits, misses] */
export type Hits = [number, number]

export interface AssetAccuracy {
  confirmed: number
  likely: Hits
  possible: Hits
  unknown: number
  ai: Hits
}

/** `suggested`: latest generated AI suggestion per asset id (the one a person saw before confirming). */
export function tallyAssetAccuracy(
  confirmed: readonly Asset[],
  suggested: ReadonlyMap<string, string>
): AssetAccuracy {
  const tally: AssetAccuracy = {
    confirmed: 0,
    likely: [0, 0],
    possible: [0, 0],
    unknown: 0,
    ai: [0, 0],
  }
  for (const asset of confirmed) {
    tally.confirmed += 1
    const inference = inferDeviceCategory(asset)
    if (inference.tier === 'unknown') tally.unknown += 1
    else tally[inference.tier][inference.category === asset.confirmed_type ? 0 : 1] += 1
    const ai = suggested.get(String(asset.id))
    if (ai) tally.ai[ai === asset.confirmed_type ? 0 : 1] += 1
  }
  return tally
}

export async function measureAssetAccuracy(payload: Payload, req?: PayloadRequest) {
  const [confirmed, suggestions] = await Promise.all([
    payload.find({
      collection: 'assets',
      overrideAccess: true,
      depth: 0,
      pagination: false,
      where: { identification_status: { equals: 'confirmed' }, confirmed_type: { exists: true } },
      req,
    }),
    payload.find({
      collection: 'ai-requests',
      overrideAccess: true,
      depth: 0,
      pagination: false,
      sort: '-createdAt',
      where: { kind: { equals: 'asset_type' }, outcome: { equals: 'generated' } },
      select: { asset: true, suggested_type: true },
      req,
    }),
  ])
  const suggested = new Map<string, string>()
  for (const row of suggestions.docs) {
    const id = String(row.asset)
    if (!suggested.has(id) && row.suggested_type) suggested.set(id, row.suggested_type)
  }
  return tallyAssetAccuracy(confirmed.docs, suggested)
}
