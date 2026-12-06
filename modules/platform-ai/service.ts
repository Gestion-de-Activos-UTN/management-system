import { httpClient } from '@/lib/http-client'
import type { OrganizationAiSettings, PlatformAiDefaults } from '@/domain/ai/config'
import type { UsageTotals } from '@/domain/ai/usage'
import type { OrganizationAiUpdate, PlatformAiDefaultsInput } from './schema'

export type AiUseView = { model: string; daily_limit: number } | null

export type AiUsageResponse = {
  days: number
  /** daily_limit here is the environment cap (SIAM_AI_*_DAILY_LIMIT). */
  environment: { configured: boolean; explanation: AiUseView; asset: AiUseView }
  /** Platform-wide defaults over the environment; null keeps the environment cap. */
  defaults: PlatformAiDefaults
  total: UsageTotals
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
