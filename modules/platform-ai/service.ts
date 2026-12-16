import { httpClient } from '@/lib/http-client'
import type { OrganizationAiSettings, PlatformAiDefaults } from '@/domain/ai/config'
import type { FeedbackTotals, UsageDay, UsageTotals } from '@/domain/ai/usage'
import type { AssetAccuracy } from '@/domain/ai/asset-accuracy'
import type { AiRunUse, OrganizationAiUpdate, PlatformAiDefaultsInput } from './schema'

export type AiUseView = { model: string; daily_limit: number } | null

export type AiUsageResponse = {
  days: number
  /** daily_limit here is the environment cap (SIAM_AI_*_DAILY_LIMIT). */
  environment: { configured: boolean; explanation: AiUseView; asset: AiUseView }
  /** Platform-wide defaults over the environment; null keeps the environment cap. */
  defaults: PlatformAiDefaults
  total: UsageTotals
  daily: UsageDay[]
  /** Votes cast or changed in the period. */
  feedback: FeedbackTotals
  /** Over every confirmed asset, not just the period. */
  accuracy: AssetAccuracy
  organizations: {
    id: string
    name: string
    is_active: boolean
    usage: UsageTotals
    /** limit null: that use is off for the organization (environment, suspension or cap 0). */
    today: Record<'explanation' | 'asset', { used: number; limit: number | null }>
    ai: OrganizationAiSettings
  }[]
}

export type AiKeyResponse = {
  configured: boolean
  key: { limit: number | null; limit_remaining: number | null; usage: number } | null
}

export const getAiUsage = (days: number) =>
  httpClient.get<AiUsageResponse>(`/api/v1/platform-admin/ai/usage?days=${days}`)

export const getAiKey = () => httpClient.get<AiKeyResponse>('/api/v1/platform-admin/ai/key')

export const updateOrganizationAi = (id: string, input: OrganizationAiUpdate) =>
  httpClient.post<{ ai: OrganizationAiSettings }>(
    `/api/v1/platform-admin/organizations/${id}/ai`,
    input
  )

export const updatePlatformAiDefaults = (input: PlatformAiDefaultsInput) =>
  httpClient.post<{ defaults: PlatformAiDefaults }>('/api/v1/platform-admin/ai/defaults', input)

export const runOrganizationAi = (id: string, use: AiRunUse) =>
  httpClient.post<{ queued: true }>(`/api/v1/platform-admin/organizations/${id}/ai/run`, { use })

export type AiHealthResponse = {
  key_failures_24h: number
  /** Null once a later request got an answer. */
  active_key_failure: { error_code: 'account' | 'no_compliant_provider'; at: string } | null
}

export const getAiHealth = () =>
  httpClient.get<AiHealthResponse>('/api/v1/platform-admin/ai/health')
