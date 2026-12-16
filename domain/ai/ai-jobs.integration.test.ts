import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getPayload, type Payload, type PayloadRequest } from 'payload'
import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import config from '../../payload.config'
import { recalculateRisk } from '@/domain/risk/recalculateRisk'
import { manualResult, member, seedRiskOrganization } from '@/domain/risk/risk-integration-seed'
import { aiFeedbackEndpoint } from '@/endpoints/aiFeedback'
import { latestRiskEvaluationEndpoint } from '@/endpoints/risk'
import type { LatestRiskResponse } from '@/modules/risk/service'
import { onIntegrationTeardown } from '@/testing/integration-teardown'
import { requestsToday } from './ai-requests'
import type { AiConfig } from './config'
import { explainControlsJob } from './explanations'
import { suggestAssetTypesJob } from './asset-suggestions'
import { AiError } from './openrouter'

// Capa LLM against Postgres, with the model replaced by stubs: rows, AuditLog events, daily caps
// per use, fingerprint reuse, the 24 h block of content failures and the organization-only scope.

const usage = { tokens_in: 100, tokens_out: 50, cost: 0.0004, generation_id: 'gen-test' }
const explanation = {
  resumen: 'El control protege el acceso privilegiado a los equipos.',
  motivos: [
    {
      motivo: 'answer_generic_or_default|A.8.2.privileged_access|generic_or_default||',
      por_que: 'La revisión declara que no se controlan los accesos privilegiados.',
      consecuencias: ['Podría usarse una cuenta privilegiada de forma indebida.'],
      acciones: ['Revisar quién tiene privilegios de administración.'],
    },
  ],
}
const config_ = (assetLimit = 1): AiConfig => ({
  apiKey: 'test-key',
  explanation: { enabled: true, model: 'test/explain', dailyLimit: 30 },
  asset: { enabled: true, model: 'test/asset', dailyLimit: assetLimit },
})
// risk/latest reads its config from process.env (aiConfig()): without these the explanations are
// `unavailable` wherever the environment has no AI configured (CI, the host).
Object.assign(process.env, {
  OPENROUTER_API_KEY: 'test-key',
  SIAM_AI_EXPLANATION_MODEL: 'test/explain',
})
// Past the 30-minute quiet period of the evaluation just written.
const later = () => new Date(Date.now() + 60 * 60 * 1000)

async function seed(payload: Payload) {
  const seeded = await seedRiskOrganization(payload)
  const organizationId = String(seeded.organization.id)
  const ids = {
    organizationId,
    officeId: String(seeded.office.id),
    assetId: String(seeded.server.id),
  }
  const future = new Date(Date.now() + 86_400_000).toISOString()
  // A scored answer alone produces no Deficiencias reason: it needs the sub-answer behind it.
  const result = manualResult(ids, 'A.8.2', 0, future)
  await payload.create({
    collection: 'compliance-results',
    overrideAccess: true,
    data: {
      ...result,
      evidence_snapshot: {
        evaluation_effect: {
          ...result.evidence_snapshot.evaluation_effect,
          sub_efficacies: [
            {
              question_key: 'A.8.2.privileged_access',
              option_key: 'generic_or_default',
              base: 0,
              adjusted: 0,
              answered_at: null,
            },
          ],
        },
      },
    },
  })
  await recalculateRisk(payload, { organizationId })
  onIntegrationTeardown(async () => {
    const db = (payload.db as unknown as PostgresAdapter).drizzle
    await db.execute(
      sql`DELETE FROM audit_network_contexts WHERE chain_id = ${`org:${organizationId}`}`
    )
    await db.execute(sql`DELETE FROM audit_logs WHERE chain_id = ${`org:${organizationId}`}`)
    // Votes reference the requests: they go first.
    await payload.delete({
      collection: 'ai-feedback',
      overrideAccess: true,
      where: { organization: { equals: organizationId } },
    })
    await payload.delete({
      collection: 'ai-requests',
      overrideAccess: true,
      where: { organization: { equals: organizationId } },
    })
  })
  return { ...seeded, organizationId }
}

const auditActions = async (payload: Payload, organizationId: string) =>
  (
    await payload.find({
      collection: 'audit-logs',
      where: { chain_id: { equals: `org:${organizationId}` } },
      pagination: false,
      overrideAccess: true,
      depth: 0,
    })
  ).docs.map(row => (row as unknown as { action_code: string }).action_code)

const requests = (payload: Payload, organizationId: string, kind: string) =>
  payload.find({
    collection: 'ai-requests',
    overrideAccess: true,
    depth: 0,
    pagination: false,
    where: { organization: { equals: organizationId }, kind: { equals: kind } },
  })

test('explain-controls: genera, audita, no repite la misma huella y respeta el período de calma', async () => {
  const payload = await getPayload({ config })
  const { organizationId } = await seed(payload)
  let calls = 0
  const explain = async () => {
    calls += 1
    return { output: explanation, usage, dropped: 0, repaired: false }
  }
  const deps = { config: config_(), explain, organizationIds: [organizationId] }

  // Inside the quiet period: nothing is sent.
  assert.equal((await explainControlsJob(payload, { ...deps, now: new Date() })).generated, 0)

  const first = await explainControlsJob(payload, { ...deps, now: later() })
  assert.ok(first.generated > 0, 'at least one control with deficiencies')
  const rows = (await requests(payload, organizationId, 'control_explanation')).docs
  assert.equal(rows.length, first.generated)
  assert.ok(rows.every(row => row.outcome === 'generated' && row.cost === usage.cost))
  const actions = await auditActions(payload, organizationId)
  assert.equal(
    actions.filter(action => action === 'ai.explanation_generated').length,
    first.generated
  )

  // Same fingerprint: a recalculation without material change sends nothing new.
  await recalculateRisk(payload, { organizationId })
  const before = calls
  assert.equal((await explainControlsJob(payload, { ...deps, now: later() })).generated, 0)
  assert.equal(calls, before)
})

test('explain-controls: recálculos sin cambio material no reinician la espera', async () => {
  const payload = await getPayload({ config })
  const { organizationId } = await seed(payload)
  const deps = {
    config: config_(),
    explain: async () => ({ output: explanation, usage, dropped: 0, repaired: false }),
    organizationIds: [organizationId],
  }
  const start = Date.now()
  const minutes = (value: number) => new Date(start + value * 60_000)
  // The job sees the deficiencies 25 min after the evaluation: still inside the wait.
  assert.equal((await explainControlsJob(payload, { ...deps, now: minutes(25) })).generated, 0)
  // An office scan recalculates at minute 20 without changing anything material…
  await recalculateRisk(payload, { organizationId })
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
  const db = (payload.db as unknown as PostgresAdapter).drizzle
  await db.execute(
    sql`UPDATE risk_evaluations SET evaluated_at = ${minutes(20).toISOString()} WHERE id = ${evaluation.id}`
  )
  // …so at minute 35 the deficiencies have been unchanged for 35 min and are explained.
  assert.ok((await explainControlsJob(payload, { ...deps, now: minutes(35) })).generated > 0)
})

test('corrida forzada: sin espera, reintenta fallas bloqueadas y respeta el tope', async () => {
  const payload = await getPayload({ config })
  const seeded = await seed(payload)
  const { organizationId } = seeded
  const organizationIds = [organizationId]
  // Content failure inside the quiet period: blocked for 24 h for the scheduled run.
  const failed = await explainControlsJob(payload, {
    config: config_(),
    organizationIds,
    force: true,
    now: new Date(),
    explain: async () => {
      throw new AiError('validation_failed', 'stub', usage)
    },
  })
  assert.ok(failed.failed > 0, 'force skips the quiet period')
  const ok = async () => ({ output: explanation, usage, dropped: 0, repaired: false })
  const deps = { config: config_(), organizationIds, explain: ok, now: later() }
  assert.equal((await explainControlsJob(payload, deps)).generated, 0)
  // Forced: the blocked controls are sent again.
  assert.equal(
    (await explainControlsJob(payload, { ...deps, force: true })).generated,
    failed.failed
  )

  // Assets: a failure only blocks the scheduled run; the daily cap still holds when forced.
  await seedUnknownAssets(payload, seeded)
  const assetFailed = await suggestAssetTypesJob(payload, {
    config: config_(2),
    organizationIds,
    suggest: async () => {
      throw new AiError('invalid_output', 'stub', usage)
    },
  })
  assert.equal(assetFailed.failed, 2)
  const suggest = async () => ({
    output: { type: 'server' as const, confidence: 'low' as const, signals: ['port:tcp:80'] },
    usage,
  })
  const capped = await suggestAssetTypesJob(payload, {
    config: config_(2),
    organizationIds,
    force: true,
    suggest,
  })
  assert.equal(capped.suggested, 0, 'cap of 2 already used today')
  const forced = await suggestAssetTypesJob(payload, {
    config: config_(4),
    organizationIds,
    force: true,
    suggest,
  })
  assert.equal(forced.suggested, 2)
})

test('explain-controls: un fallo de contenido bloquea 24 h y deja el estado unavailable; uno transitorio no', async () => {
  const payload = await getPayload({ config })
  const { organizationId } = await seed(payload)
  const failing = (kind: 'validation_failed' | 'rate_limited') => async () => {
    throw new AiError(kind, 'stub', usage)
  }
  const deps = { config: config_(), organizationIds: [organizationId], now: later() }

  const transient = await explainControlsJob(payload, { ...deps, explain: failing('rate_limited') })
  assert.ok(transient.failed > 0)
  // Transient: retried on the next run.
  const content = await explainControlsJob(payload, {
    ...deps,
    explain: failing('validation_failed'),
  })
  assert.equal(content.failed, transient.failed)
  // Content failure: blocked within 24 h.
  const blocked = await explainControlsJob(payload, {
    ...deps,
    explain: failing('validation_failed'),
  })
  assert.equal(blocked.failed, 0)
  const failedEvents = (await auditActions(payload, organizationId)).filter(
    action => action === 'ai.explanation_generated'
  )
  assert.equal(failedEvents.length, transient.failed * 2)
})

/** Two unconfirmed assets the heuristic is unsure about: candidates for a suggestion. */
async function seedUnknownAssets(payload: Payload, seeded: Awaited<ReturnType<typeof seed>>) {
  for (const hostname of ['unknown-a', 'unknown-b'])
    await payload.create({
      collection: 'assets',
      overrideAccess: true,
      context: { systemJob: true },
      data: {
        asset_id: `ai-${hostname}-${Math.random().toString(36).slice(2)}`,
        agent: (seeded.server.agent as string) ?? undefined,
        office: seeded.office.id,
        organization: seeded.organizationId,
        ip: `10.0.0.${hostname === 'unknown-a' ? 21 : 22}`,
        hostname,
        status: 'active',
        identified: false,
        services: [{ port: 80, state: 'open', product: 'nginx' }],
      },
    })
}

test('explain-controls: una falla de la key corta toda la corrida y no gasta el tope', async () => {
  const payload = await getPayload({ config })
  const first = await seed(payload)
  const second = await seed(payload)
  const organizationIds = [first.organizationId, second.organizationId]
  let calls = 0
  const summary = await explainControlsJob(payload, {
    config: config_(),
    organizationIds,
    now: later(),
    explain: async () => {
      calls += 1
      throw new AiError('account', 'stub', usage)
    },
  })
  // One request reaches OpenRouter; the other organization is never tried.
  assert.equal(calls, 1)
  assert.equal(summary.failed, 1)
  for (const organizationId of organizationIds)
    assert.equal(await requestsToday(payload, organizationId, 'control_explanation', new Date()), 0)
  // The failed request is still recorded and audited: the data already left SIAM.
  const rows = [
    ...(await requests(payload, first.organizationId, 'control_explanation')).docs,
    ...(await requests(payload, second.organizationId, 'control_explanation')).docs,
  ]
  assert.equal(rows.length, 1)
  assert.equal(rows[0].error_code, 'account')
})

test('suggest-asset-types: sin proveedor ZDR corta la corrida y no gasta el tope', async () => {
  const payload = await getPayload({ config })
  const seeded = await seed(payload)
  await seedUnknownAssets(payload, seeded)
  let calls = 0
  const summary = await suggestAssetTypesJob(payload, {
    config: config_(2),
    organizationIds: [seeded.organizationId],
    suggest: async () => {
      calls += 1
      throw new AiError('no_compliant_provider', 'stub', usage)
    },
  })
  assert.equal(calls, 1)
  assert.equal(summary.failed, 1)
  assert.equal(await requestsToday(payload, seeded.organizationId, 'asset_type', new Date()), 0)
})

test('suggest-asset-types: tope propio por uso y sin tocar confirmed_type', async () => {
  const payload = await getPayload({ config })
  const seeded = await seed(payload)
  const { organizationId } = seeded
  await seedUnknownAssets(payload, seeded)
  const suggest = async () => ({
    output: { type: 'server' as const, confidence: 'low' as const, signals: ['port:tcp:80'] },
    usage,
  })
  // Asset cap 1: only one asset is sent, and explanations keep their own cap.
  const summary = await suggestAssetTypesJob(payload, {
    config: config_(1),
    suggest,
    organizationIds: [organizationId],
  })
  assert.equal(summary.suggested, 1)
  const explained = await explainControlsJob(payload, {
    config: config_(1),
    explain: async () => ({ output: explanation, usage, dropped: 0, repaired: false }),
    organizationIds: [organizationId],
    now: later(),
  })
  assert.ok(explained.generated > 0)
  const rows = (await requests(payload, organizationId, 'asset_type')).docs
  assert.equal(rows.length, 1)
  assert.equal(rows[0].suggested_type, 'server')
  const asset = await payload.findByID({
    collection: 'assets',
    id: rows[0].asset as string,
    overrideAccess: true,
    depth: 0,
  })
  assert.ok(!asset.confirmed_type)
  assert.ok((await auditActions(payload, organizationId)).includes('ai.asset_type_suggested'))
})

test('risk/latest: la oficina recibe solo sus motivos; nunca en una evaluación histórica', async () => {
  const payload = await getPayload({ config })
  const { organizationId, office } = await seed(payload)
  await recalculateRisk(payload, { organizationId, officeId: String(office.id) })
  // The stored text also explains a motive this office does not have (another office's).
  const foreign = {
    ...explanation.motivos[0],
    motivo: 'answer_multiple_as_needed|A.8.2.privileged_access|multiple_as_needed||',
    por_que: 'Texto de otra oficina.',
  }
  await explainControlsJob(payload, {
    config: config_(),
    organizationIds: [organizationId],
    now: later(),
    explain: async () => ({
      output: { ...explanation, motivos: [...explanation.motivos, foreign] },
      usage,
      dropped: 0,
      repaired: false,
    }),
  })
  const admin = await member(payload, organizationId, [String(office.id)], 'org_admin')
  const call = async (query = '') => {
    const response = await latestRiskEvaluationEndpoint.handler({
      payload,
      user: { id: admin, collection: 'users' },
      context: {},
      url: `http://localhost/api/v1/risk/latest${query}`,
    } as unknown as PayloadRequest)
    return (await response.json()) as LatestRiskResponse
  }
  const organization = await call()
  assert.ok(organization.deficiencies.length > 0)
  const orgView = organization.explanations?.['A.8.2']
  assert.equal(orgView?.status, 'current')
  assert.equal(orgView?.text?.resumen, explanation.resumen)
  assert.equal(organization.maturity_unknown, true)
  const officeResponse = await call(`?office_id=${office.id}`)
  const officeView = officeResponse.explanations?.['A.8.2']
  assert.deepEqual(
    officeView?.text?.motivos.map(motive => motive.motivo),
    [explanation.motivos[0].motivo]
  )
  assert.ok(officeView?.text?.motivos[0].titulo)
  // Nothing about the other office reaches the client.
  assert.doesNotMatch(JSON.stringify(officeResponse), /Texto de otra oficina/)
  assert.equal(officeView?.text?.resumen, undefined)
  assert.equal(officeView?.partial, true)
  const evaluationId = organization.evaluation?.id
  assert.ok(evaluationId)
  assert.equal((await call(`?evaluation_id=${evaluationId}`)).explanations, undefined)
})

test('valoración: un voto por persona, reemplazable, auditado y aislado por organización', async () => {
  const payload = await getPayload({ config })
  const { organizationId, office } = await seed(payload)
  const other = await seed(payload)
  await recalculateRisk(payload, { organizationId, officeId: String(office.id) })
  await explainControlsJob(payload, {
    config: config_(),
    organizationIds: [organizationId],
    now: later(),
    explain: async () => ({ output: explanation, usage, dropped: 0, repaired: false }),
  })
  const requestId = String(
    (await requests(payload, organizationId, 'control_explanation')).docs[0].id
  )
  const viewer = await member(payload, organizationId, [String(office.id)], 'org_viewer')
  const outsider = await member(
    payload,
    other.organizationId,
    [String(other.office.id)],
    'org_admin'
  )
  const vote = (user: string, body: unknown) =>
    aiFeedbackEndpoint.handler({
      payload,
      user: { id: user, collection: 'users' },
      context: {},
      url: `http://localhost/api/v1/risk/explanations/${requestId}/feedback`,
      routeParams: { id: requestId },
      json: async () => body,
    } as unknown as PayloadRequest)
  const feedbackRows = () =>
    payload.find({
      collection: 'ai-feedback',
      overrideAccess: true,
      depth: 0,
      where: { ai_request: { equals: requestId } },
    })
  const feedbackEvents = async () =>
    (await auditActions(payload, organizationId)).filter(
      action => action === 'ai.explanation_feedback'
    ).length

  assert.equal((await vote(viewer, { vote: 'down' })).status, 400, '👎 needs a reason')
  assert.equal((await vote(viewer, { vote: 'up', reason: 'unclear' })).status, 400)
  assert.equal((await vote(outsider, { vote: 'up' })).status, 404, 'another organization')
  assert.equal((await vote(viewer, { vote: 'up' })).status, 200)
  assert.equal((await vote(viewer, { vote: 'down', reason: 'unclear' })).status, 200)
  const rows = await feedbackRows()
  assert.equal(rows.totalDocs, 1, 'the new vote replaces the previous one')
  assert.equal(rows.docs[0].reason, 'unclear')
  assert.equal(await feedbackEvents(), 2)
  // The same vote again writes nothing.
  assert.equal((await vote(viewer, { vote: 'down', reason: 'unclear' })).status, 200)
  assert.equal(await feedbackEvents(), 2)

  const latest = await latestRiskEvaluationEndpoint.handler({
    payload,
    user: { id: viewer, collection: 'users' },
    context: {},
    // A viewer reads its office: the vote comes back in that scope too.
    url: `http://localhost/api/v1/risk/latest?office_id=${office.id}`,
  } as unknown as PayloadRequest)
  const body = (await latest.json()) as LatestRiskResponse
  assert.deepEqual(body.explanations?.['A.8.2']?.my_vote, { vote: 'down', reason: 'unclear' })
  await payload.delete({
    collection: 'ai-feedback',
    overrideAccess: true,
    where: { ai_request: { equals: requestId } },
  })
})
