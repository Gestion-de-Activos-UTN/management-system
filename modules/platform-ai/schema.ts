import { z } from 'zod'
import { TEXT_RULES } from '@/lib/text-rules'

// Shared by the platform «IA» forms and POST /v1/platform-admin/organizations/:id/ai.
const DailyLimit = z.number().int().min(0).max(10_000).nullable()

export const OrganizationAiUpdateSchema = z.object({
  suspended: z.boolean(),
  /** Only, and required, when the organization goes from active to suspended (checked by the domain). */
  reason: z
    .string()
    .trim()
    .min(3)
    .max(500)
    .regex(...TEXT_RULES.free)
    .optional(),
  /** null: the environment cap. 0 turns that use off for this organization only. */
  explanation_daily_limit: DailyLimit,
  asset_daily_limit: DailyLimit,
})
export type OrganizationAiUpdate = z.infer<typeof OrganizationAiUpdateSchema>

export const AI_USAGE_PERIODS = [7, 30, 90] as const
export const AiUsageQuerySchema = z.object({
  days: z.coerce
    .number()
    .refine(days => (AI_USAGE_PERIODS as readonly number[]).includes(days))
    .default(30),
})

/** Platform-wide default caps: null means the environment one. */
export const PlatformAiDefaultsSchema = z.object({
  explanation_daily_limit: DailyLimit,
  asset_daily_limit: DailyLimit,
})
export type PlatformAiDefaultsInput = z.infer<typeof PlatformAiDefaultsSchema>

/** «Generar ahora»: which AI job to run for one organization. */
export const AI_RUN_USES = ['explanations', 'asset_types'] as const
export const AiRunSchema = z.object({ use: z.enum(AI_RUN_USES) })
export type AiRunUse = (typeof AI_RUN_USES)[number]
