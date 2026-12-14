import type { Payload, Where } from 'payload'
import { createLocalReq } from 'payload'
import type { AiRequest, Asset } from '@/app/types/payload-types'
import { inferDeviceCategory, type DeviceInference } from '@/domain/assets/inferDeviceCategory'
import { organizationFeatures } from '@/domain/subscriptions/features'
import { aiConfig, organizationAiConfig, type AiConfig } from './config'
import { isBlockingFailure, recordAiRequest, requestsToday, stopsRun } from './ai-requests'
import { assetEvidence, technicalFingerprint, type EvidenceSignal } from './fingerprints'
import { AiError, type ChatJsonDeps } from './openrouter'
import {
  ASSET_PROMPT_VERSION,
  suggestAssetType,
  type AssetTypeSuggestion,
} from './suggest-asset-type'

// Asset type suggestions (documentation/planes/capa-llm §2): only for unconfirmed assets the
// heuristic is unsure about, once per technical fingerprint, in a job apart from ingestion.

/** The heuristic is enough: a confident and coherent answer. */
export const heuristicIsEnough = (inference: DeviceInference) =>
  inference.tier === 'likely' && !inference.conflicting

const unconfirmed = (asset: Pick<Asset, 'identified' | 'identification_status'>) =>
  !asset.identified || asset.identification_status === 'needs_review'

export function assetFingerprint(asset: Asset, model: string) {
  const evidence = assetEvidence(asset)
  return {
    evidence,
    fingerprint: technicalFingerprint(evidence, {
      prompt: ASSET_PROMPT_VERSION,
      grounding: '',
      model,
    }),
  }
}

export type SuggestionOrigin = 'heuristic' | 'ai' | 'awaiting_ai' | 'disagree'

export interface AssetSuggestionView {
  origin: SuggestionOrigin
  heuristic: { type: DeviceInference['category']; tier: DeviceInference['tier']; signals: string[] }
  ai: {
    type: AssetTypeSuggestion['type']
    confidence: AssetTypeSuggestion['confidence']
    /** Evidence SIAM observed and the model cited; never text written by the model. */
    signals: EvidenceSignal[]
    generated_at: string
  } | null
}

type Row = Pick<AiRequest, 'fingerprint' | 'outcome' | 'error_code' | 'output' | 'createdAt'>

/** Pure: which suggestion to show and with which origin. */
export function deriveSuggestion(input: {
  enabled: boolean
  confirmed: boolean
  inference: DeviceInference
  evidence: readonly EvidenceSignal[]
  fingerprint: string
  /** Rows of this asset with the current fingerprint, newest first. */
  rows: readonly Row[]
  now: Date
}): AssetSuggestionView {
  const heuristic = {
    type: input.inference.category,
    tier: input.inference.tier,
    signals: input.inference.signals,
  }
  const base = { heuristic, ai: null }
  if (!input.enabled || input.confirmed || heuristicIsEnough(input.inference))
    return { ...base, origin: 'heuristic' }
  const generated = input.rows.find(row => row.outcome === 'generated')
  if (!generated) {
    // A content failure falls back to the heuristic instead of waiting forever.
    const failed = input.rows.some(row => isBlockingFailure(row, input.now))
    return { ...base, origin: failed ? 'heuristic' : 'awaiting_ai' }
  }
  const output = generated.output as AssetTypeSuggestion
  const cited = new Set(output.signals)
  const ai = {
    type: output.type,
    confidence: output.confidence,
    signals: input.evidence.filter(signal => cited.has(signal.id)),
    generated_at: generated.createdAt,
  }
  const disagree = Boolean(heuristic.type) && heuristic.type !== output.type
  return { heuristic, ai, origin: disagree ? 'disagree' : 'ai' }
}

/** Suggestion state of one asset, for the detail view and the identification modal. */
export async function loadAssetSuggestion(
  payload: Payload,
  asset: Asset,
  now: Date,
  globalConfig: AiConfig = aiConfig()
): Promise<AssetSuggestionView> {
  const inference = inferDeviceCategory(asset)
  const config = await organizationAiConfig(payload, String(asset.organization), globalConfig)
  const use = config.asset
  const { evidence, fingerprint } = assetFingerprint(asset, use.enabled ? use.model : '')
  const rows = use.enabled
    ? (
        await payload.find({
          collection: 'ai-requests',
          overrideAccess: true,
          depth: 0,
          sort: '-createdAt',
          limit: 10,
          where: {
            organization: { equals: asset.organization as string },
            kind: { equals: 'asset_type' },
            asset: { equals: asset.id },
            fingerprint: { equals: fingerprint },
          },
        })
      ).docs
    : []
  return deriveSuggestion({
    enabled: use.enabled,
    confirmed: !unconfirmed(asset),
    inference,
    evidence,
    fingerprint,
    rows,
    now,
  })
}

export interface AssetJobDeps {
  /** Restricts the run to these organizations (tests share the dev database). */
  organizationIds?: readonly string[]
  config?: AiConfig
  now?: Date
  chat?: ChatJsonDeps
  suggest?: typeof suggestAssetType
  /** «Generar ahora»: fingerprints whose only rows are failures are sent again. */
  force?: boolean
}

/** Job `suggest-asset-types`: one suggestion per unconfirmed doubtful asset and fingerprint. */
export async function suggestAssetTypesJob(payload: Payload, deps: AssetJobDeps = {}) {
  const config = deps.config ?? aiConfig()
  const use = config.asset
  const summary = { organizations: 0, suggested: 0, failed: 0 }
  if (!use.enabled || !config.apiKey) return summary
  const now = deps.now ?? new Date()
  const suggest = deps.suggest ?? suggestAssetType
  const req = await createLocalReq({}, payload)
  const organizations = await payload.find({
    collection: 'organizations',
    where: {
      is_active: { equals: true },
      ...(deps.organizationIds ? { id: { in: [...deps.organizationIds] } } : {}),
    },
    overrideAccess: true,
    depth: 0,
    pagination: false,
    select: {},
  })
  for (const organization of organizations.docs) {
    const organizationId = String(organization.id)
    if (!(await organizationFeatures(req, organizationId)).asset_inventory) continue
    // Suspension and own caps of the organization (platform «IA» section); same rule as the UI.
    const orgConfig = await organizationAiConfig(payload, organizationId, config)
    const orgUse = orgConfig.asset
    if (!orgUse.enabled) continue
    let remaining =
      orgUse.dailyLimit - (await requestsToday(payload, organizationId, 'asset_type', now))
    if (remaining <= 0) continue
    // ponytail: reads every unconfirmed asset of the organization each run; page it or keep the
    // fingerprint on the asset if fleets of unconfirmed devices get large.
    const where: Where = {
      and: [
        { organization: { equals: organizationId } },
        { status: { not_equals: 'retired' } },
        {
          or: [
            { identified: { not_equals: true } },
            { identification_status: { equals: 'needs_review' } },
          ],
        },
      ],
    }
    const assets = (
      await payload.find({
        collection: 'assets',
        where,
        overrideAccess: true,
        depth: 0,
        pagination: false,
      })
    ).docs
    const candidates = assets
      .map(asset => ({
        asset,
        inference: inferDeviceCategory(asset),
        ...assetFingerprint(asset, orgUse.model),
      }))
      .filter(candidate => !heuristicIsEnough(candidate.inference))
    if (!candidates.length) continue
    const previous = (
      await payload.find({
        collection: 'ai-requests',
        overrideAccess: true,
        depth: 0,
        pagination: false,
        select: {
          asset: true,
          fingerprint: true,
          outcome: true,
          error_code: true,
          createdAt: true,
        },
        where: {
          organization: { equals: organizationId },
          kind: { equals: 'asset_type' },
          fingerprint: { in: candidates.map(candidate => candidate.fingerprint) },
        },
      })
    ).docs
    // Same evidence on two assets gives the same fingerprint: the pair is what was answered.
    const done = new Set(
      previous
        .filter(row => row.outcome === 'generated' || (!deps.force && isBlockingFailure(row, now)))
        .map(row => `${row.asset}|${row.fingerprint}`)
    )
    const todo = candidates.filter(
      candidate => !done.has(`${candidate.asset.id}|${candidate.fingerprint}`)
    )
    if (todo.length) summary.organizations += 1
    for (const candidate of todo) {
      if (remaining <= 0) break
      remaining -= 1
      const result = await suggest(
        {
          apiKey: config.apiKey,
          model: orgUse.model,
          evidence: candidate.evidence,
          heuristic: candidate.inference,
        },
        deps.chat
      ).catch((error: unknown) => {
        if (error instanceof AiError) return error
        throw error
      })
      await recordAiRequest(payload, {
        organizationId,
        officeId: candidate.asset.office as string,
        kind: 'asset_type',
        assetId: String(candidate.asset.id),
        fingerprint: candidate.fingerprint,
        model: orgUse.model,
        promptVersion: ASSET_PROMPT_VERSION,
        result:
          result instanceof AiError
            ? result
            : { output: result.output, usage: result.usage, suggestedType: result.output.type },
        auditPayload: {
          asset_id: String(candidate.asset.id),
          ...(result instanceof AiError
            ? {}
            : { suggested_type: result.output.type, confidence: result.output.confidence }),
        },
      })
      if (result instanceof AiError) summary.failed += 1
      else summary.suggested += 1
      // The remaining organizations would fail the same way and spend their cap for nothing.
      if (stopsRun(payload, 'suggest-asset-types', result)) return summary
    }
  }
  return summary
}
