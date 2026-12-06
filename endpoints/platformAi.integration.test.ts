import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getPayload } from 'payload'
import type { Endpoint, Payload, PayloadRequest } from 'payload'
import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import config from '../payload.config'
import type { AiConfig } from '@/domain/ai/config'
import { explainControlsJob } from '@/domain/ai/explanations'
import { AiError } from '@/domain/ai/openrouter'
import { recalculateRisk } from '@/domain/risk/recalculateRisk'
import { manualResult, member, seedRiskOrganization } from '@/domain/risk/risk-integration-seed'
import { onIntegrationTeardown } from '@/testing/integration-teardown'
import type { AiUsageResponse } from '@/modules/platform-ai/service'
import { openRouterKeyStatus, platformAiEndpoints } from './platformAi'

// Platform «IA» section against Postgres: usage per organization and error kind, the same «today»
// the jobs count, suspension and own caps with their audit events, and platform-only access.

function endpoint(method: Endpoint['method'], path: string) {
  const found = platformAiEndpoints.find(item => item.method === method && item.path === path)
  assert.ok(found, `${method} ${path}`)
  return found
}

function request(
  payload: Payload,
  user: { id: string; collection: 'users' | 'admins' },
  options: { id?: string; body?: unknown; url?: string } = {}
) {
  return {
    payload,
    user,
    context: {},
    url: options.url ?? 'http://localhost/api',
    routeParams: { id: options.id },
    json: async () => options.body ?? {},
  } as unknown as PayloadRequest
}

async function platformAdmin(payload: Payload) {
  const roles = await payload.find({
    collection: 'roles',
    where: { slug: { equals: 'platform_admin' } },
    overrideAccess: true,
    limit: 1,
  })
  const role =
    roles.docs[0] ??
    (await payload.create({
      collection: 'roles',
      overrideAccess: true,
      data: {
        slug: 'platform_admin',
        name: 'Platform',
        rank: 0,
        scope: 'platform',
        is_platform_role: true,
      },
    }))
  const admin = await payload.create({
    collection: 'admins',
    overrideAccess: true,
    data: {
      role: role.id,
      email: `platform-${crypto.randomUUID()}@example.test`,
      password: 'x'.repeat(16),
      status: 'active',
    },
  })
  return { id: String(admin.id), collection: 'admins' as const }
}

const explanation = {
  resumen: 'Hay cuentas con privilegios sin revisar.',
  por_que: 'La revisión declara que no se controlan los accesos privilegiados.',
  consecuencias: ['Podría usarse una cuenta privilegiada de forma indebida.'],
  acciones: ['Revisar quién tiene privilegios de administración.'],
}
const usage = { tokens_in: 100, tokens_out: 50, cost: 0.0004, generation_id: 'gen-test' }
const aiOn: AiConfig = {
  apiKey: 'test-key',
  explanation: { enabled: true, model: 'test/explain', dailyLimit: 30 },
  asset: { enabled: true, model: 'test/asset', dailyLimit: 50 },
}
const later = () => new Date(Date.now() + 60 * 60 * 1000)

// The usage endpoint reads its config from process.env (aiConfig()): pin it to aiOn so «today»
// limits don't depend on the runner's .env (CI has no key/models → every limit read null).
// node --test runs each file in its own process, so this doesn't leak into other files.
Object.assign(process.env, {
  OPENROUTER_API_KEY: aiOn.apiKey,
  SIAM_AI_EXPLANATION_MODEL: 'test/explain',
  SIAM_AI_ASSET_MODEL: 'test/asset',
  SIAM_AI_EXPLANATION_DAILY_LIMIT: '30',
  SIAM_AI_ASSET_DAILY_LIMIT: '50',
})

/** An organization with two A.8 deficiencies, so the explanation job has two controls to send. */
async function seed(payload: Payload) {
  const seeded = await seedRiskOrganization(payload)
  const organizationId = String(seeded.organization.id)
  const ids = {
    organizationId,
    officeId: String(seeded.office.id),
    assetId: String(seeded.server.id),
  }
  const future = new Date(Date.now() + 86_400_000).toISOString()
  for (const [controlKey, question, option] of [
    ['A.8.2', 'A.8.2.privileged_access', 'generic_or_default'],
    ['A.8.7', 'A.8.7.protection_active', 'none'],
  ] as const) {
    const result = manualResult(ids, controlKey, 0, future)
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
                question_key: question,
                option_key: option,
                base: 0,
                adjusted: 0,
                answered_at: null,
              },
            ],
          },
        },
      },
    })
  }
  await recalculateRisk(payload, { organizationId })
  onIntegrationTeardown(async () => {
    const db = (payload.db as unknown as PostgresAdapter).drizzle
    await db.execute(
      sql`DELETE FROM audit_network_contexts WHERE chain_id = ${`org:${organizationId}`}`
    )
    await db.execute(sql`DELETE FROM audit_logs WHERE chain_id = ${`org:${organizationId}`}`)
    await payload.delete({
      collection: 'ai-requests',
      overrideAccess: true,
      where: { organization: { equals: organizationId } },
    })
  })
  return { ...seeded, organizationId, officeId: ids.officeId }
}

const usageOf = async (payload: Payload, admin: { id: string; collection: 'admins' }) => {
  const response = await endpoint('get', '/v1/platform-admin/ai/usage').handler(
    request(payload, admin, { url: 'http://localhost/api?days=7' })
  )
  assert.equal(response.status, 200)
  return (await response.json()) as AiUsageResponse
}

const update = (
  payload: Payload,
  admin: { id: string; collection: 'admins' },
  id: string,
  body: unknown
) =>
  endpoint('post', '/v1/platform-admin/organizations/:id/ai').handler(
    request(payload, admin, { id, body })
  )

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

test('platform ai: solo el panel de plataforma, nunca una persona ni ?asOrganization', async () => {
  const payload = await getPayload({ config })
  const { organizationId, officeId } = await seed(payload)
  const admin = await platformAdmin(payload)
  const orgAdmin = {
    id: await member(payload, organizationId, [officeId], 'org_admin'),
    collection: 'users' as const,
  }
  const usagePath = endpoint('get', '/v1/platform-admin/ai/usage')
  assert.equal((await usagePath.handler(request(payload, orgAdmin))).status, 403)
  const visiting = request(payload, admin, {
    url: `http://localhost/api?asOrganization=${organizationId}`,
  })
  assert.equal((await usagePath.handler(visiting)).status, 403)
  const suspend = {
    suspended: true,
    reason: 'Prueba',
    explanation_daily_limit: null,
    asset_daily_limit: null,
  }
  assert.equal((await update(payload, orgAdmin as never, organizationId, suspend)).status, 403)
  const invalidDays = await usagePath.handler(
    request(payload, admin, { url: 'http://localhost/api?days=8' })
  )
  assert.equal(invalidDays.status, 400)
})

test('platform ai: uso por organización y errores por tipo; «hoy» es lo que cuenta el job', async () => {
  const payload = await getPayload({ config })
  const { organizationId } = await seed(payload)
  const admin = await platformAdmin(payload)
  let calls = 0
  const result = await explainControlsJob(payload, {
    config: aiOn,
    now: later(),
    organizationIds: [organizationId],
    explain: async () => {
      calls += 1
      if (calls === 1) return { output: explanation, usage }
      throw new AiError('account', '402', usage)
    },
  })
  assert.deepEqual([result.generated, result.failed], [1, 1])

  const body = await usageOf(payload, admin)
  const row = body.organizations.find(item => item.id === organizationId)
  assert.ok(row)
  assert.equal(row.usage.requests, 2)
  assert.equal(row.usage.failed, 1)
  assert.deepEqual(row.usage.errors, { account: 1 })
  assert.equal(row.usage.tokens_in, 200)
  assert.ok(body.total.requests >= 2)
  // Same counter as requestsToday in the job: generated and failed since 00:00 UTC, except key or
  // model failures (`account` here), which are not the organization's consumption.
  assert.equal(row.today.explanation.used, 1)
  assert.equal(row.ai.suspended, false)
})

test('platform ai: suspender con motivo y auditado frena los jobs; reanudar y topes propios', async () => {
  const payload = await getPayload({ config })
  const { organizationId } = await seed(payload)
  const admin = await platformAdmin(payload)
  const base = { explanation_daily_limit: null, asset_daily_limit: null }
  const explain = async () => ({ output: explanation, usage })
  const job = () =>
    explainControlsJob(payload, {
      config: aiOn,
      now: later(),
      organizationIds: [organizationId],
      explain,
    })

  const noReason = await update(payload, admin, organizationId, { suspended: true, ...base })
  assert.equal(noReason.status, 400)
  const suspended = await update(payload, admin, organizationId, {
    suspended: true,
    reason: 'Uso anómalo en pruebas',
    ...base,
  })
  assert.equal(suspended.status, 200)
  assert.equal((await job()).generated, 0)

  let body = await usageOf(payload, admin)
  let row = body.organizations.find(item => item.id === organizationId)!
  assert.equal(row.ai.suspended, true)
  assert.equal(row.ai.suspended_reason, 'Uso anómalo en pruebas')
  assert.deepEqual(row.today.explanation, { used: 0, limit: null })

  // The reason belongs to the suspension: a new one later, or one when resuming, is refused and
  // nothing is written.
  const eventsBefore = (await auditActions(payload, organizationId)).length
  for (const body of [
    { suspended: true, reason: 'Otro motivo', ...base },
    { suspended: true, reason: 'Otro motivo', ...base, explanation_daily_limit: 5 },
    { suspended: false, reason: 'Otro motivo', ...base },
  ]) {
    const refused = await update(payload, admin, organizationId, body)
    assert.equal(refused.status, 400)
    assert.equal(((await refused.json()) as { error: string }).error, 'reason_not_applicable')
  }
  assert.equal((await auditActions(payload, organizationId)).length, eventsBefore)
  row = (await usageOf(payload, admin)).organizations.find(item => item.id === organizationId)!
  assert.equal(row.ai.suspended, true)
  assert.equal(row.ai.suspended_reason, 'Uso anómalo en pruebas')
  assert.equal(row.ai.explanation_daily_limit, null)

  // Resume with an own cap of 1: the job sends exactly one and «today» shows 1 / 1.
  const resumed = await update(payload, admin, organizationId, {
    suspended: false,
    explanation_daily_limit: 1,
    asset_daily_limit: 0,
  })
  assert.equal(resumed.status, 200)
  assert.equal((await job()).generated, 1)
  assert.equal((await job()).generated, 0)
  body = await usageOf(payload, admin)
  row = body.organizations.find(item => item.id === organizationId)!
  assert.deepEqual(row.today.explanation, { used: 1, limit: 1 })
  assert.deepEqual(row.today.asset, { used: 0, limit: null })

  // Same values again: nothing written, no event.
  const before = (await auditActions(payload, organizationId)).length
  await update(payload, admin, organizationId, {
    suspended: false,
    explanation_daily_limit: 1,
    asset_daily_limit: 0,
  })
  const actions = await auditActions(payload, organizationId)
  assert.equal(actions.length, before)
  for (const action of [
    'organization.ai_suspend',
    'organization.ai_resume',
    'organization.ai_limits_change',
  ])
    assert.ok(actions.includes(action), action)
})

test('platform ai: organización inexistente o sin suscripción, y saldo de la key', async () => {
  const payload = await getPayload({ config })
  const admin = await platformAdmin(payload)
  const body = { suspended: false, explanation_daily_limit: 3, asset_daily_limit: null }
  const missing = await update(payload, admin, crypto.randomUUID(), body)
  assert.equal(missing.status, 404)
  const { organizationId } = await seed(payload)
  await payload.delete({
    collection: 'subscriptions',
    overrideAccess: true,
    where: { organization: { equals: organizationId } },
  })
  assert.equal((await update(payload, admin, organizationId, body)).status, 409)

  assert.deepEqual(await openRouterKeyStatus(null), { configured: false, key: null })
  const ok = await openRouterKeyStatus('k', async () =>
    Response.json({ data: { limit: 5, limit_remaining: 4.5, usage: 0.5, label: 'x' } })
  )
  assert.deepEqual(ok, { configured: true, key: { limit: 5, limit_remaining: 4.5, usage: 0.5 } })
  const down = await openRouterKeyStatus('k', async () => {
    throw new Error('offline')
  })
  assert.deepEqual(down, { configured: true, key: null })
})

test('platform ai: topes por defecto de la plataforma, auditados, debajo del tope propio', async () => {
  const payload = await getPayload({ config })
  const { organizationId } = await seed(payload)
  const admin = await platformAdmin(payload)
  const defaultsPath = endpoint('post', '/v1/platform-admin/ai/defaults')
  const original = (await usageOf(payload, admin)).defaults
  const set = (body: unknown) => defaultsPath.handler(request(payload, admin, { body }))
  try {
    assert.equal((await set({ explanation_daily_limit: -1, asset_daily_limit: null })).status, 400)
    assert.equal((await set({ explanation_daily_limit: 4, asset_daily_limit: null })).status, 200)
    let row = (await usageOf(payload, admin)).organizations.find(
      item => item.id === organizationId
    )!
    assert.equal(row.today.explanation.limit, 4)
    await update(payload, admin, organizationId, {
      suspended: false,
      explanation_daily_limit: 2,
      asset_daily_limit: null,
    })
    row = (await usageOf(payload, admin)).organizations.find(item => item.id === organizationId)!
    assert.equal(row.today.explanation.limit, 2)
    const platformEvents = await payload.find({
      collection: 'audit-logs',
      where: {
        chain_id: { equals: 'platform' },
        action_code: { equals: 'ai.default_limits_change' },
      },
      overrideAccess: true,
      depth: 0,
      limit: 1,
    })
    assert.ok(platformEvents.totalDocs > 0)
  } finally {
    await set(original)
  }
})
