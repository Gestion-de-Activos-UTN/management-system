import type { Endpoint } from 'payload'
import { z } from 'zod'
import {
  aiConfig,
  aiConfigFor,
  normalizeOrganizationAi,
  platformAiDefaults,
  type AiUseConfig,
} from '@/domain/ai/config'
import { AI_DEFAULTS_LOCK, updatePlatformAiDefaults } from '@/domain/ai/ai-defaults'
import { activeKeyFailure, latestConclusiveRequests, requestsToday } from '@/domain/ai/ai-requests'
import { KEY_LEVEL_AI_ERRORS } from '@/domain/ai/openrouter'
import {
  dailyAiUsage,
  summarizeAiUsage,
  summarizeFeedback,
  type UsageTotals,
} from '@/domain/ai/usage'
import { measureAssetAccuracy } from '@/domain/ai/asset-accuracy'
import { adminErrorResponse, organizationAdminLock } from '@/domain/organizations/admin-actions'
import {
  requestOrganizationAiRun,
  updateOrganizationAi,
} from '@/domain/organizations/organization-ai'
import { withTransaction } from '@/domain/with-transaction'
import { relationId } from '@/lib/relationId'
import {
  AiRunSchema,
  AiUsageQuerySchema,
  OrganizationAiUpdateSchema,
  PlatformAiDefaultsSchema,
} from '@/modules/platform-ai/schema'
import { requirePlatformAdmin } from './platform-admin-access'

// Platform «IA» section (docs/ai-layer.md §9): usage and cost from ai-requests, the OpenRouter key
// balance, and the per-organization AI control. Platform admin only, never ?asOrganization=.

const json = (body: unknown, status = 200) => Response.json(body, { status })
const DAY_MS = 86_400_000

const describeUse = (use: AiUseConfig) =>
  use.enabled ? { model: use.model, daily_limit: use.dailyLimit } : null

const aiUsageEndpoint: Endpoint = {
  path: '/v1/platform-admin/ai/usage',
  method: 'get',
  handler: async req => {
    const ctx = await requirePlatformAdmin(req)
    if (ctx instanceof Response) return ctx
    const params = new URL(req.url ?? 'http://localhost', 'http://localhost').searchParams
    const query = AiUsageQuerySchema.safeParse({ days: params.get('days') ?? undefined })
    if (!query.success) return json({ error: 'invalid_query', issues: query.error.issues }, 400)

    const now = new Date()
    // From 00:00 UTC of the first day: the totals and the daily series cover the same calendar days.
    const since = `${new Date(now.getTime() - (query.data.days - 1) * DAY_MS).toISOString().slice(0, 10)}T00:00:00.000Z`
    const config = aiConfig()
    const [defaults, rows, organizations, subscriptions, feedback, accuracy] = await Promise.all([
      platformAiDefaults(req.payload),
      req.payload.find({
        collection: 'ai-requests',
        overrideAccess: true,
        depth: 0,
        pagination: false,
        where: { createdAt: { greater_than_equal: since } },
        select: {
          organization: true,
          kind: true,
          outcome: true,
          error_code: true,
          tokens_in: true,
          tokens_out: true,
          cost: true,
          createdAt: true,
        },
        req,
      }),
      req.payload.find({
        collection: 'organizations',
        overrideAccess: true,
        depth: 0,
        pagination: false,
        select: { name: true, is_active: true },
        req,
      }),
      req.payload.find({
        collection: 'subscriptions',
        overrideAccess: true,
        depth: 0,
        pagination: false,
        select: { organization: true, ai: true },
        req,
      }),
      req.payload.find({
        collection: 'ai-feedback',
        overrideAccess: true,
        depth: 0,
        pagination: false,
        where: { updatedAt: { greater_than_equal: since } },
        select: { vote: true, reason: true },
        req,
      }),
      // Not tied to the period: it measures against every type confirmed so far.
      measureAssetAccuracy(req.payload, req),
    ])
    const { total, byOrganization } = summarizeAiUsage(rows.docs)
    const settingsOf = new Map(
      subscriptions.docs.map(doc => [relationId(doc.organization), normalizeOrganizationAi(doc.ai)])
    )
    const empty: UsageTotals = {
      requests: 0,
      failed: 0,
      tokens_in: 0,
      tokens_out: 0,
      cost: 0,
      errors: {},
    }
    const listed = organizations.docs.filter(org => org.is_active || byOrganization[String(org.id)])
    const items = await Promise.all(
      listed.map(async org => {
        const id = String(org.id)
        const settings = settingsOf.get(id) ?? normalizeOrganizationAi(undefined)
        const effective = aiConfigFor(config, settings, defaults)
        // «Hoy» with the same function the jobs use to stop: generated and failed since 00:00 UTC,
        // without key or model failures (they are not the organization's consumption).
        const [explanationToday, assetToday] = await Promise.all([
          requestsToday(req.payload, id, 'control_explanation', now),
          requestsToday(req.payload, id, 'asset_type', now),
        ])
        return {
          id,
          name: org.name,
          is_active: org.is_active !== false,
          usage: byOrganization[id] ?? empty,
          today: {
            explanation: {
              used: explanationToday,
              limit: describeUse(effective.explanation)?.daily_limit ?? null,
            },
            asset: { used: assetToday, limit: describeUse(effective.asset)?.daily_limit ?? null },
          },
          ai: settings,
        }
      })
    )
    items.sort((a, b) => b.usage.cost - a.usage.cost || a.name.localeCompare(b.name, 'es'))
    return json({
      days: query.data.days,
      environment: {
        configured: Boolean(config.apiKey),
        explanation: describeUse(config.explanation),
        asset: describeUse(config.asset),
      },
      defaults,
      total,
      daily: dailyAiUsage(rows.docs, query.data.days, now),
      feedback: summarizeFeedback(feedback.docs),
      accuracy,
      organizations: items,
    })
  },
}

const KeyResponseSchema = z.object({
  data: z.object({
    limit: z.number().nullable(),
    limit_remaining: z.number().nullable(),
    usage: z.number(),
  }),
})

/** Balance of the configured key. Never throws and never returns the key itself. */
export async function openRouterKeyStatus(apiKey: string | null, fetchFn: typeof fetch = fetch) {
  if (!apiKey) return { configured: false, key: null }
  try {
    const response = await fetchFn('https://openrouter.ai/api/v1/key', {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5_000),
    })
    const body = KeyResponseSchema.safeParse(response.ok ? await response.json() : null)
    if (!body.success) return { configured: true, key: null }
    return { configured: true, key: body.data.data }
  } catch {
    return { configured: true, key: null }
  }
}

// Apart from /usage: changing the period must not call OpenRouter again.
const aiKeyEndpoint: Endpoint = {
  path: '/v1/platform-admin/ai/key',
  method: 'get',
  handler: async req => {
    const ctx = await requirePlatformAdmin(req)
    if (ctx instanceof Response) return ctx
    return json(await openRouterKeyStatus(aiConfig().apiKey))
  },
}

const organizationAiEndpoint: Endpoint = {
  path: '/v1/platform-admin/organizations/:id/ai',
  method: 'post',
  handler: async req => {
    try {
      const ctx = await requirePlatformAdmin(req)
      if (ctx instanceof Response) return ctx
      const parsed = OrganizationAiUpdateSchema.safeParse(await req.json!().catch(() => ({})))
      if (!parsed.success) return json({ error: 'invalid_ai', issues: parsed.error.issues }, 400)
      const id = String(req.routeParams?.id ?? '')
      const ai = await withTransaction(
        req.payload,
        req,
        txReq => updateOrganizationAi(txReq, ctx, id, parsed.data),
        { lockKey: organizationAdminLock(id) }
      )
      return json({ ai })
    } catch (error) {
      return adminErrorResponse(error)
    }
  },
}

/**
 * Key or model failure still standing (a later answer clears it), for the sidebar dot and the page
 * alert, plus how many there were in 24 h. Only the local database: it never calls OpenRouter, so it
 * adds no latency to navigation.
 */
const aiHealthEndpoint: Endpoint = {
  path: '/v1/platform-admin/ai/health',
  method: 'get',
  handler: async req => {
    const ctx = await requirePlatformAdmin(req)
    if (ctx instanceof Response) return ctx
    const since = new Date(Date.now() - DAY_MS).toISOString()
    const [failures, latest] = await Promise.all([
      req.payload.count({
        collection: 'ai-requests',
        overrideAccess: true,
        where: {
          createdAt: { greater_than_equal: since },
          error_code: { in: [...KEY_LEVEL_AI_ERRORS] },
        },
        req,
      }),
      latestConclusiveRequests(req.payload, since),
    ])
    const active = activeKeyFailure(latest)
    return json({
      key_failures_24h: failures.totalDocs,
      active_key_failure: active ? { error_code: active.error_code, at: active.createdAt } : null,
    })
  },
}

// «Generar ahora»: queues a forced run of one AI job for one organization (docs/ai-layer.md §9).
const organizationAiRunEndpoint: Endpoint = {
  path: '/v1/platform-admin/organizations/:id/ai/run',
  method: 'post',
  handler: async req => {
    try {
      const ctx = await requirePlatformAdmin(req)
      if (ctx instanceof Response) return ctx
      const parsed = AiRunSchema.safeParse(await req.json!().catch(() => ({})))
      if (!parsed.success) return json({ error: 'invalid_run', issues: parsed.error.issues }, 400)
      const id = String(req.routeParams?.id ?? '')
      const result = await withTransaction(
        req.payload,
        req,
        txReq => requestOrganizationAiRun(txReq, ctx, id, parsed.data.use),
        { lockKey: organizationAdminLock(id) }
      )
      return json(result, 202)
    } catch (error) {
      return adminErrorResponse(error)
    }
  },
}

const platformAiDefaultsEndpoint: Endpoint = {
  path: '/v1/platform-admin/ai/defaults',
  method: 'post',
  handler: async req => {
    try {
      const ctx = await requirePlatformAdmin(req)
      if (ctx instanceof Response) return ctx
      const parsed = PlatformAiDefaultsSchema.safeParse(await req.json!().catch(() => ({})))
      if (!parsed.success)
        return json({ error: 'invalid_defaults', issues: parsed.error.issues }, 400)
      const defaults = await withTransaction(
        req.payload,
        req,
        txReq => updatePlatformAiDefaults(txReq, ctx, parsed.data),
        { lockKey: AI_DEFAULTS_LOCK }
      )
      return json({ defaults })
    } catch (error) {
      return adminErrorResponse(error)
    }
  },
}

export const platformAiEndpoints: Endpoint[] = [
  platformAiDefaultsEndpoint,
  aiUsageEndpoint,
  aiKeyEndpoint,
  organizationAiEndpoint,
  organizationAiRunEndpoint,
  aiHealthEndpoint,
]
