import type { Payload } from 'payload'
import type { AiRequest, RiskContribution } from '@/app/types/payload-types'
import { maturityLevel, type MaturityLevel } from '@/domain/organizations/maturity'
import { createLocalReq } from 'payload'
import { listedPriority, type Reason } from '@/domain/risk/priority'
import { organizationFeatures } from '@/domain/subscriptions/features'
import { aiConfig, organizationAiConfig, type AiConfig } from './config'
import { isBlockingFailure, recordAiRequest, requestsToday, stopsRun } from './ai-requests'
import {
  EXPLANATION_PROMPT_VERSION,
  MAX_PROMPT_MOTIVES,
  explainControl,
  explanationMaterial,
  motiveHeading,
} from './explain-control'
import {
  controlContext,
  controlFingerprint,
  deficiencyReasons,
  listedDeficiencyControls,
  reasonFact,
  reasonIdentity,
  type ContributionRow,
  type ControlContext,
  type ReasonFact,
} from './fingerprints'
import { GROUNDING_VERSION } from './grounding.generated'
import { AiError, type ChatJsonDeps } from './openrouter'
import type { AiVote } from './ai-feedback'
import type { StoredExplanation, StoredMotive } from './validate-explanation'

// Explanations per control and organization (documentation/planes/capa-llm §1). The state is never
// stored: it is derived on read by comparing the current material fingerprint with the rows of
// ai-requests, so it cannot drift from the evaluation it describes.

/**
 * Wait after the last material change of a control: someone is probably still loading information.
 * «Generar ahora» in the platform «IA» section skips it (JobDeps.force).
 */
export const QUIET_PERIOD_MS = 30 * 60 * 1000
/** A control whose fingerprint keeps changing is explained anyway after this: no starvation. */
export const MAX_QUIET_WAIT_MS = 2 * 60 * 60 * 1000

export interface QuietEntry {
  fingerprint: string
  /** When this fingerprint appeared, as far as SIAM can tell. */
  since: number
  /** When the control started waiting, across fingerprint changes. */
  waitingSince: number
}

/**
 * Pure: the wait of one control. A new or changed fingerprint starts at the evaluation that carries
 * it (never earlier than its real change); an unchanged one keeps its start, so recalculations
 * without material change (scans, agents going on or offline) do not restart the wait.
 */
export function quietWait(
  entry: QuietEntry | undefined,
  fingerprint: string,
  evaluatedAt: number,
  now: number
): { entry: QuietEntry; ready: boolean } {
  const next =
    entry?.fingerprint === fingerprint
      ? entry
      : { fingerprint, since: evaluatedAt, waitingSince: entry?.waitingSince ?? evaluatedAt }
  return {
    entry: next,
    ready: now - next.since >= QUIET_PERIOD_MS || now - next.waitingSince >= MAX_QUIET_WAIT_MS,
  }
}

// ponytail: per process (on globalThis, so Next's HMR keeps it in dev). A restart starts again from
// the latest evaluated_at, the previous rule. Store `since` in the database if the job ever runs on
// more than one instance.
const quietState = ((
  globalThis as { __siamAiQuietWait?: Map<string, Map<string, QuietEntry>> }
).__siamAiQuietWait ??= new Map())

export type ExplanationStatus = 'current' | 'stale' | 'pending' | 'unavailable'

/** State of one control's explanation for the organization, as stored. */
export interface ExplanationState {
  status: ExplanationStatus
  text?: StoredExplanation
  generated_at?: string
  /** The ai-requests row: what a vote (👍/👎) refers to. */
  request_id?: string
}

/** What a scope (organization, office, assigned offices) is shown, motive titles included. */
export interface ExplanationView {
  status: ExplanationStatus
  text?: {
    /** Omitted when the scope sees only part of the motives: it could describe the rest. */
    resumen?: string
    motivos: Array<StoredMotive & { titulo: string; detalle?: string }>
  }
  generated_at?: string
  request_id?: string
  /** The scope sees only part of the organization's motives. */
  partial?: boolean
  /** The reader's own 👍/👎, set by the endpoint. */
  my_vote?: AiVote
}

type Row = Pick<
  AiRequest,
  'id' | 'control_key' | 'fingerprint' | 'outcome' | 'error_code' | 'output' | 'createdAt'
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
}): ExplanationState {
  if (!input.enabled) return { status: 'unavailable' }
  const current = input.matching.find(row => row.outcome === 'generated')
  if (current) return view('current', current)
  // A content failure is not «en preparación»: show only the deterministic text meanwhile.
  if (input.matching.some(row => isBlockingFailure(row, input.now)))
    return { status: 'unavailable' }
  if (input.latestGenerated) return view('stale', input.latestGenerated)
  return { status: 'pending' }
}

const view = (status: ExplanationStatus, row: Row): ExplanationState => ({
  status,
  text: row.output as unknown as StoredExplanation,
  generated_at: row.createdAt,
  request_id: String(row.id),
})

/**
 * Pure: what one scope is shown of the organization's explanations. Each control keeps only the
 * motives the scope's own deficiencies have (never text about another office), titled with SIAM's
 * label; with part of them hidden the summary goes too. A control outside the scope, or left
 * without motives, shows no AI text: `pending` when a stale text is about to be replaced by one that
 * covers what the scope lists.
 */
export function explanationViews(
  states: Record<string, ExplanationState>,
  scopeRows: readonly Pick<ContributionRow, 'control_key' | 'reasons'>[],
  options: { partialScope: boolean }
): Record<string, ExplanationView> {
  const result: Record<string, ExplanationView> = {}
  for (const [controlKey, state] of Object.entries(states)) {
    const facts = new Map<string, ReasonFact>()
    for (const row of scopeRows) {
      if (row.control_key !== controlKey) continue
      for (const reason of deficiencyReasons(row)) {
        const fact = reasonFact(reason)
        facts.set(reasonIdentity(fact), facts.get(reasonIdentity(fact)) ?? fact)
      }
    }
    if (!facts.size) continue
    if (!state.text) {
      result[controlKey] = { status: state.status }
      continue
    }
    const motivos = state.text.motivos
      .filter(motive => facts.has(motive.motivo))
      .map(motive => ({ ...motive, ...motiveHeading(facts.get(motive.motivo)!) }))
    if (!motivos.length) {
      const listed = scopeRows.some(
        row =>
          row.control_key === controlKey && listedPriority((row.reasons ?? []) as Reason[]) !== null
      )
      result[controlKey] = {
        status: state.status === 'stale' && listed ? 'pending' : 'unavailable',
      }
      continue
    }
    const partial = options.partialScope && motivos.length < state.text.motivos.length
    result[controlKey] = {
      status: state.status,
      generated_at: state.generated_at,
      request_id: state.request_id,
      ...(partial ? { partial } : {}),
      text: partial ? { motivos } : { resumen: state.text.resumen, motivos },
    }
  }
  return result
}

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
      fingerprint: controlFingerprint(explanationMaterial(context, input.maturity), versions),
    }
  })
}

/** State of each control's explanation, with two indexed reads at most per control. */
export async function loadExplanations(
  payload: Payload,
  input: OrganizationExplanationInput,
  now: Date,
  globalConfig: AiConfig = aiConfig()
): Promise<Record<string, ExplanationState>> {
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
  const result: Record<string, ExplanationState> = {}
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
                // Another prompt version has another shape: never shown as «stale».
                prompt_version: { equals: EXPLANATION_PROMPT_VERSION },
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
      select: { control_key: true, reasons: true },
    })
  ).docs as Pick<RiskContribution, 'control_key' | 'reasons'>[]
  return { evaluatedAt: new Date(evaluation.evaluated_at), rows: rows as ContributionRow[] }
}

export interface JobDeps {
  /** Restricts the run to these organizations (tests share the dev database). */
  organizationIds?: readonly string[]
  config?: AiConfig
  now?: Date
  chat?: ChatJsonDeps
  explain?: typeof explainControl
  /** «Generar ahora»: no quiet period, and content failures within 24 h are retried. */
  force?: boolean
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
    // Dropped here and rebuilt below: only controls still waiting keep an entry.
    const waits = quietState.get(organizationId)
    quietState.delete(organizationId)
    if (!(await organizationFeatures(req, organizationId)).risk_score) continue
    // Suspension and own caps of the organization (platform «IA» section); same rule as the UI.
    const orgConfig = await organizationAiConfig(payload, organizationId, config)
    const orgUse = orgConfig.explanation
    if (!orgUse.enabled) continue
    const latest = await latestOrganizationContributions(payload, organizationId)
    if (!latest) continue
    const maturity = await organizationMaturity(payload, organizationId)
    const input = { organizationId, rows: latest.rows, maturity }
    const states = await loadExplanations(payload, input, now, orgConfig)
    const nextWaits = new Map<string, QuietEntry>()
    const todo = explainableControls(input, orgUse.model).filter(control => {
      const status = states[control.controlKey]?.status
      // With the use enabled, `unavailable` only means a blocked content failure.
      if (deps.force) return status !== 'current'
      if (!['pending', 'stale'].includes(status)) return false
      const wait = quietWait(
        waits?.get(control.controlKey),
        control.fingerprint,
        latest.evaluatedAt.getTime(),
        now.getTime()
      )
      nextWaits.set(control.controlKey, wait.entry)
      return wait.ready
    })
    if (nextWaits.size) quietState.set(organizationId, nextWaits)
    if (!todo.length) continue
    let remaining =
      orgUse.dailyLimit - (await requestsToday(payload, organizationId, 'control_explanation', now))
    if (remaining <= 0) continue
    summary.organizations += 1
    for (const control of todo) {
      if (remaining <= 0) break
      remaining -= 1
      // Here and not in promptMotives, which also runs on every page read.
      const motives = new Set(control.context.reasons.map(reasonIdentity)).size
      if (motives > MAX_PROMPT_MOTIVES)
        payload.logger.warn(
          {
            job: 'explain-controls',
            organization_id: organizationId,
            control_key: control.controlKey,
            motives,
            sent: MAX_PROMPT_MOTIVES,
          },
          '[ai] explain-controls: motivos sin explicar por el tope por control'
        )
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
