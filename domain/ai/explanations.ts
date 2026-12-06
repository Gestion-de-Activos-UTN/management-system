import type { Payload } from 'payload'
import type { AiRequest, RiskContribution } from '@/app/types/payload-types'
import { maturityLevel, type MaturityLevel } from '@/domain/organizations/maturity'
import { createLocalReq } from 'payload'
import { organizationFeatures } from '@/domain/subscriptions/features'
import { aiConfig, organizationAiConfig, type AiConfig } from './config'
import { isBlockingFailure, recordAiRequest, requestsToday, stopsRun } from './ai-requests'
import { EXPLANATION_PROMPT_VERSION, explainControl } from './explain-control'
import {
  controlContext,
  controlFingerprint,
  listedDeficiencyControls,
  type ContributionRow,
  type ControlContext,
} from './fingerprints'
import { GROUNDING_VERSION } from './grounding.generated'
import { AiError, type ChatJsonDeps } from './openrouter'
import type { Explanation } from './validate-explanation'

// Explanations per control and organization (documentation/planes/capa-llm §1). The state is never
// stored: it is derived on read by comparing the current material fingerprint with the rows of
// ai-requests, so it cannot drift from the evaluation it describes.

/**
 * Wait after the last recalculation: someone is probably still loading information.
 * ponytail: deferred (documentation/01-estado-actual.md, «Posibles mejoras»): a «Generar
 * explicaciones ahora» action per organization in the platform «IA» section that skips this wait,
 * keeps the daily cap and is audited.
 */
export const QUIET_PERIOD_MS = 30 * 60 * 1000

export type ExplanationStatus = 'current' | 'stale' | 'pending' | 'unavailable'

export interface ExplanationView {
  status: ExplanationStatus
  text?: Explanation
  generated_at?: string
}

type Row = Pick<
  AiRequest,
  'control_key' | 'fingerprint' | 'outcome' | 'error_code' | 'output' | 'createdAt'
>

/** Pure: the order of the rules is the contract (docs/ai-layer.md). */
export function deriveExplanationStatus(input: {
  enabled: boolean
  fingerprint: string
  /** Rows with the current fingerprint. */
  matching: readonly Row[]
  /** Latest generated row of the control, any fingerprint. */
  latestGenerated: Row | null
  now: Date
}): ExplanationView {
  if (!input.enabled) return { status: 'unavailable' }
  const current = input.matching.find(row => row.outcome === 'generated')
  if (current) return view('current', current)
  // A content failure is not «en preparación»: show only the deterministic text meanwhile.
  if (input.matching.some(row => isBlockingFailure(row, input.now)))
    return { status: 'unavailable' }
  if (input.latestGenerated) return view('stale', input.latestGenerated)
  return { status: 'pending' }
}

const view = (status: ExplanationStatus, row: Row): ExplanationView => ({
  status,
  text: row.output as Explanation,
  generated_at: row.createdAt,
})

export interface OrganizationExplanationInput {
  organizationId: string
  rows: readonly ContributionRow[]
  maturity: MaturityLevel | null
}

/**
 * Fingerprint and context of every control the Deficiencias list shows, for one model, in the
 * list's order: the daily cap reaches the most relevant ones first.
 */
export function explainableControls(input: OrganizationExplanationInput, model: string) {
  const versions = { prompt: EXPLANATION_PROMPT_VERSION, grounding: GROUNDING_VERSION, model }
  return listedDeficiencyControls(input.rows).map(controlKey => {
    const context = controlContext(input.rows, controlKey)
    return {
      controlKey,
      context,
      fingerprint: controlFingerprint(context, input.maturity, versions),
    }
  })
}

/** State of each control's explanation, with two indexed reads at most per control. */
export async function loadExplanations(
  payload: Payload,
  input: OrganizationExplanationInput,
  now: Date,
  globalConfig: AiConfig = aiConfig()
): Promise<Record<string, ExplanationView>> {
  const config = await organizationAiConfig(payload, input.organizationId, globalConfig)
  const use = config.explanation
  if (!use.enabled) {
    return Object.fromEntries(
      listedDeficiencyControls(input.rows).map(key => [key, { status: 'unavailable' as const }])
    )
  }
  const controls = explainableControls(input, use.model)
  if (!controls.length) return {}
  const base = {
    organization: { equals: input.organizationId },
    kind: { equals: 'control_explanation' },
  }
  const matching = (
    await payload.find({
      collection: 'ai-requests',
      overrideAccess: true,
      depth: 0,
      pagination: false,
      where: { ...base, fingerprint: { in: controls.map(control => control.fingerprint) } },
    })
  ).docs
  const result: Record<string, ExplanationView> = {}
  await Promise.all(
    controls.map(async ({ controlKey, fingerprint }) => {
      const own = matching.filter(row => row.fingerprint === fingerprint)
      const latestGenerated = own.some(row => row.outcome === 'generated')
        ? null
        : ((
            await payload.find({
              collection: 'ai-requests',
              overrideAccess: true,
              depth: 0,
              limit: 1,
              sort: '-createdAt',
              where: {
                ...base,
                control_key: { equals: controlKey },
                outcome: { equals: 'generated' },
              },
            })
          ).docs[0] ?? null)
      result[controlKey] = deriveExplanationStatus({
        enabled: true,
        fingerprint,
        matching: own,
        latestGenerated,
        now,
      })
    })
  )
  return result
}

/** Maturity of an organization as the Diccionario reads it; null = unknown, never assumed. */
export async function organizationMaturity(payload: Payload, organizationId: string) {
  const settings = await payload.find({
    collection: 'organization-settings',
    where: { organization: { equals: organizationId } },
    overrideAccess: true,
    depth: 0,
    limit: 1,
  })
  const doc = settings.docs[0]
  return maturityLevel(doc?.maturity_it_owner, doc?.maturity_security_budget)
}

/** Contributions of the latest organization-wide evaluation, or null when there is none. */
export async function latestOrganizationContributions(payload: Payload, organizationId: string) {
  const evaluation = (
    await payload.find({
      collection: 'risk-evaluations',
      overrideAccess: true,
      depth: 0,
      limit: 1,
      sort: '-evaluated_at',
      where: { organization: { equals: organizationId }, office: { exists: false } },
    })
  ).docs[0]
  if (!evaluation) return null
  const rows = (
    await payload.find({
      collection: 'risk-contributions',
      overrideAccess: true,
      depth: 0,
      pagination: false,
      where: { evaluation: { equals: evaluation.id } },
      select: { control_key: true, asset_type: true, criticality: true, reasons: true },
    })
  ).docs as Pick<RiskContribution, 'control_key' | 'asset_type' | 'criticality' | 'reasons'>[]
  return { evaluatedAt: new Date(evaluation.evaluated_at), rows: rows as ContributionRow[] }
}

export interface JobDeps {
  /** Restricts the run to these organizations (tests share the dev database). */
  organizationIds?: readonly string[]
  config?: AiConfig
  now?: Date
  chat?: ChatJsonDeps
  explain?: typeof explainControl
}

/**
 * Job `explain-controls`: generates the missing or stale explanations of every active
 * organization with the risk score, after its quiet period and up to its own daily cap.
 */
export async function explainControlsJob(payload: Payload, deps: JobDeps = {}) {
  const config = deps.config ?? aiConfig()
  const use = config.explanation
  const summary = { organizations: 0, generated: 0, failed: 0 }
  if (!use.enabled || !config.apiKey) return summary
  const now = deps.now ?? new Date()
  const explain = deps.explain ?? explainControl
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
    if (!(await organizationFeatures(req, organizationId)).risk_score) continue
    // Suspension and own caps of the organization (platform «IA» section); same rule as the UI.
    const orgConfig = await organizationAiConfig(payload, organizationId, config)
    const orgUse = orgConfig.explanation
    if (!orgUse.enabled) continue
    const latest = await latestOrganizationContributions(payload, organizationId)
    // ponytail: evaluated_at stands for «last change»; a recalculation without changes restarts
    // the wait too. Store when the fingerprint changed if this delays explanations too much.
    if (!latest || now.getTime() - latest.evaluatedAt.getTime() < QUIET_PERIOD_MS) continue
    const maturity = await organizationMaturity(payload, organizationId)
    const input = { organizationId, rows: latest.rows, maturity }
    const states = await loadExplanations(payload, input, now, orgConfig)
    const todo = explainableControls(input, orgUse.model).filter(control =>
      ['pending', 'stale'].includes(states[control.controlKey]?.status)
    )
    if (!todo.length) continue
    let remaining =
      orgUse.dailyLimit - (await requestsToday(payload, organizationId, 'control_explanation', now))
    if (remaining <= 0) continue
    summary.organizations += 1
    for (const control of todo) {
      if (remaining <= 0) break
      remaining -= 1
      const result = await generate(
        explain,
        config.apiKey,
        orgUse.model,
        control.context,
        maturity,
        deps.chat
      )
      await recordAiRequest(payload, {
        organizationId,
        kind: 'control_explanation',
        controlKey: control.controlKey,
        fingerprint: control.fingerprint,
        model: orgUse.model,
        promptVersion: EXPLANATION_PROMPT_VERSION,
        groundingVersion: GROUNDING_VERSION,
        result,
        auditPayload: { control_key: control.controlKey, grounding_version: GROUNDING_VERSION },
      })
      if (result instanceof AiError) summary.failed += 1
      else summary.generated += 1
      // The remaining organizations would fail the same way and spend their cap for nothing.
      if (stopsRun(payload, 'explain-controls', result)) return summary
    }
  }
  return summary
}

async function generate(
  explain: typeof explainControl,
  apiKey: string,
  model: string,
  context: ControlContext,
  maturity: MaturityLevel | null,
  chat?: ChatJsonDeps
) {
  try {
    const { output, usage } = await explain({ apiKey, model, context, maturity }, chat)
    return { output: output as unknown as Record<string, unknown>, usage }
  } catch (error) {
    // Key and model failures are logged by stopsRun, which also ends the run.
    if (error instanceof AiError) return error
    throw error
  }
}
