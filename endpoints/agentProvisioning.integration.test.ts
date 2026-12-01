import { test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { getPayload } from 'payload'
import type { Payload, PayloadRequest } from 'payload'
import config from '../payload.config'
import { withScannerFixture } from '../domain/agents/scanner-source-fixture'
import { agentProvisioningEndpoint } from './agentProvisioning'

// Mismo enfoque que assetIdentify.integration.test.ts (Local API real + PayloadRequest mínimo).
function fakeRequest(
  payload: Payload,
  opts: { user?: { id: string; collection: 'users' }; body?: unknown }
) {
  return {
    payload,
    user: opts.user,
    context: {},
    url: 'http://localhost/api/v1/agents/provision',
    json: async () => opts.body ?? {},
  } as unknown as PayloadRequest
}

async function zipEntries(res: Response) {
  const zip = await JSZip.loadAsync(await res.arrayBuffer())
  return Object.values(zip.files)
    .filter(entry => !entry.dir)
    .map(entry => entry.name)
}

async function seedTenant(payload: Payload, roleSlug: 'org_admin' | 'org_viewer') {
  const organization = await payload.create({
    collection: 'organizations',
    data: { name: `Org ${Math.random()}` },
    overrideAccess: true,
  })
  const subscription = await payload.create({
    collection: 'subscriptions',
    data: {
      organization: organization.id,
      level: 'basic',
      max_offices: 3,
      user_limits: { org_admin: 1, office_manager: 2, org_viewer: 4 },
      features: { asset_inventory: true },
    },
    overrideAccess: true,
  })
  await payload.update({
    collection: 'organizations',
    id: organization.id,
    data: { subscription: subscription.id },
    overrideAccess: true,
  })
  const office = await payload.create({
    collection: 'offices',
    data: { organization: organization.id, name: 'Oficina Test', is_active: true },
    overrideAccess: true,
  })
  const existingRole = await payload.find({
    collection: 'roles',
    where: { slug: { equals: roleSlug } },
    overrideAccess: true,
    limit: 1,
  })
  const role =
    existingRole.docs[0] ??
    (await payload.create({
      collection: 'roles',
      data: {
        slug: roleSlug,
        name: roleSlug,
        rank: roleSlug === 'org_admin' ? 2 : 3,
        scope: 'organization',
        is_platform_role: false,
      },
      overrideAccess: true,
    }))
  const user = await payload.create({
    collection: 'users',
    data: {
      name: 'Test User',
      email: `u-${Math.random().toString(36).slice(2)}@test.local`,
      password: 'x'.repeat(12),
    },
    overrideAccess: true,
  })
  await payload.create({
    collection: 'organization-memberships',
    data: {
      user: user.id,
      organization: organization.id,
      offices: [office.id],
      role: role.id,
      status: 'active',
      is_active: true,
    },
    overrideAccess: true,
  })
  return { organization, office, user }
}

test('POST /v1/agents/provision: 401 sin sesión', async () => {
  const payload = await getPayload({ config })
  const res = await agentProvisioningEndpoint.handler(
    fakeRequest(payload, { body: { office_id: 'x' } })
  )
  assert.equal(res.status, 401)
})

test('POST /v1/agents/provision: 403 sin permiso de create sobre agents (org_viewer)', async () => {
  const payload = await getPayload({ config })
  const { office, user } = await seedTenant(payload, 'org_viewer')

  const res = await agentProvisioningEndpoint.handler(
    fakeRequest(payload, {
      user: { id: String(user.id), collection: 'users' },
      body: { office_id: String(office.id) },
    })
  )
  assert.equal(res.status, 403)
})

test('POST /v1/agents/provision: rechaza (403 vía assertOrganizationMatches) una office de otra organización', async () => {
  const payload = await getPayload({ config })
  const { user } = await seedTenant(payload, 'org_admin')
  const otherOrg = await payload.create({
    collection: 'organizations',
    data: { name: `Org ${Math.random()}` },
    overrideAccess: true,
  })
  const otherOffice = await payload.create({
    collection: 'offices',
    data: { organization: otherOrg.id, name: 'Otra Org', is_active: true },
    overrideAccess: true,
  })

  await assert.rejects(
    async () => {
      await agentProvisioningEndpoint.handler(
        fakeRequest(payload, {
          user: { id: String(user.id), collection: 'users' },
          body: { office_id: String(otherOffice.id) },
        })
      )
    },
    (e: unknown) => (e as { status?: number }).status === 403
  )
})

test('POST /v1/agents/provision: 201 happy path crea el agent y devuelve el .zip', async () => {
  await withScannerFixture(async () => {
    const payload = await getPayload({ config })
    const { office, user } = await seedTenant(payload, 'org_admin')

    const res = await agentProvisioningEndpoint.handler(
      fakeRequest(payload, {
        user: { id: String(user.id), collection: 'users' },
        body: { office_id: String(office.id) },
      })
    )
    assert.equal(res.status, 201)
    assert.equal(res.headers.get('Content-Type'), 'application/zip')

    const agents = await payload.find({
      collection: 'agents',
      where: { office: { equals: office.id } },
      overrideAccess: true,
      limit: 1,
    })
    assert.equal(agents.docs.length, 1)
    assert.equal(agents.docs[0].is_active, true)

    // Sin `platform` en el body el paquete sigue siendo POSIX (Linux x64).
    const entries = await zipEntries(res)
    assert.equal(entries.includes('siam-agent/siam-agent'), true)
    assert.equal(entries.includes('siam-agent/.env'), true)
    assert.equal(entries.includes('siam-agent/README.md'), true)
    assert.equal(entries.includes('siam-agent/siam-agent.exe'), false)
    assert.equal(entries.includes('start-agent.sh'), false)
  })
})

test('POST /v1/agents/provision: platform=windows devuelve el paquete ejecutable de Windows', async () => {
  await withScannerFixture(async () => {
    const payload = await getPayload({ config })
    const { office, user } = await seedTenant(payload, 'org_admin')

    const res = await agentProvisioningEndpoint.handler(
      fakeRequest(payload, {
        user: { id: String(user.id), collection: 'users' },
        body: { office_id: String(office.id), platform: 'windows' },
      })
    )
    assert.equal(res.status, 201)
    assert.match(
      res.headers.get('Content-Disposition') ?? '',
      /attachment; filename="agent-[0-9a-f-]+-windows\.zip"/
    )

    const entries = await zipEntries(res)
    assert.equal(entries.includes('siam-agent/siam-agent.exe'), true)
    assert.equal(entries.includes('siam-agent/start-agent.cmd'), true)
    assert.equal(entries.includes('siam-agent/.env'), true)
    assert.equal(entries.includes('siam-agent/README.md'), true)
    assert.equal(entries.includes('siam-agent/siam-agent'), false)
  })
})

test('POST /v1/agents/provision: 500 agent_package_unavailable cuando falta el ZIP base y no crea agente', async () => {
  const payload = await getPayload({ config })
  const { office, user } = await seedTenant(payload, 'org_admin')
  const previous = process.env.SCANNER_SOURCE_ROOT
  process.env.SCANNER_SOURCE_ROOT = `/tmp/siam-missing-release-${Math.random().toString(36).slice(2)}`
  try {
    const res = await agentProvisioningEndpoint.handler(
      fakeRequest(payload, {
        user: { id: String(user.id), collection: 'users' },
        body: { office_id: String(office.id) },
      })
    )
    assert.equal(res.status, 500)
    assert.deepEqual(await res.json(), { error: 'agent_package_unavailable' })

    const agents = await payload.find({
      collection: 'agents',
      where: { office: { equals: office.id } },
      overrideAccess: true,
      limit: 1,
    })
    assert.equal(agents.docs.length, 0)
  } finally {
    if (previous == null) delete process.env.SCANNER_SOURCE_ROOT
    else process.env.SCANNER_SOURCE_ROOT = previous
  }
})

test('POST /v1/agents/provision: 400 con un platform desconocido', async () => {
  const payload = await getPayload({ config })
  const { office, user } = await seedTenant(payload, 'org_admin')

  const res = await agentProvisioningEndpoint.handler(
    fakeRequest(payload, {
      user: { id: String(user.id), collection: 'users' },
      body: { office_id: String(office.id), platform: 'solaris' },
    })
  )
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, 'platform_invalid')
})

test('POST /v1/agents/provision: 409 cuando la organización agotó sus agentes', async () => {
  // El handler arma el ZIP antes de chequear la cuota (ver agentProvisioning.ts): sin el
  // fixture dependería de ../scanner-prototype, que no existe en CI.
  await withScannerFixture(async () => {
    const payload = await getPayload({ config })
    const { office, user } = await seedTenant(payload, 'org_admin')
    // Plan 'basic' permite 1 agente por oficina (agents_per_office) — provisionar uno ya la agota,
    // sin depender de ningún override de límite (max_active_agents no existe más, ver limits.ts).
    await payload.create({
      collection: 'agents',
      data: {
        id: `agent-${Math.random()}`,
        office: office.id,
        is_active: true,
        lifecycle_status: 'active',
      },
      overrideAccess: true,
    })
    const res = await agentProvisioningEndpoint.handler(
      fakeRequest(payload, {
        user: { id: String(user.id), collection: 'users' },
        body: { office_id: String(office.id) },
      })
    )
    assert.equal(res.status, 409)
    assert.equal((await res.json()).error, 'agent_limit_reached')
  })
})
