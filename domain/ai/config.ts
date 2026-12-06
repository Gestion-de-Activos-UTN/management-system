// Capa LLM (documentation/planes/capa-llm): configuración leída del entorno. Cada uso queda apagado
// mientras no tenga modelo: se habilita recién después de revisar sus respuestas a mano.
// Nunca se loguea la clave; los errores nombran la variable, no el valor.
import type { Payload } from 'payload'

export const AI_VARIABLES = {
  apiKey: 'OPENROUTER_API_KEY',
  explanationModel: 'SIAM_AI_EXPLANATION_MODEL',
  assetModel: 'SIAM_AI_ASSET_MODEL',
  explanationDailyLimit: 'SIAM_AI_EXPLANATION_DAILY_LIMIT',
  assetDailyLimit: 'SIAM_AI_ASSET_DAILY_LIMIT',
} as const

export type AiUse = 'explanation' | 'asset'

export type AiUseConfig = { enabled: false } | { enabled: true; model: string; dailyLimit: number }

export interface AiConfig {
  apiKey: string | null
  explanation: AiUseConfig
  asset: AiUseConfig
}

const DEFAULT_LIMIT: Record<AiUse, number> = { explanation: 30, asset: 50 }

// Slugs de OpenRouter: `proveedor/modelo`, opcionalmente con `:variante`.
const MODEL_SLUG = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i

function limit(raw: string | undefined, variable: string, fallback: number): number {
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > 10_000)
    throw new Error(`${variable} debe ser un entero entre 0 y 10000.`)
  return value
}

function parseUse(
  env: Record<string, string | undefined>,
  apiKey: string | null,
  kind: AiUse
): AiUseConfig {
  const modelVariable =
    kind === 'explanation' ? AI_VARIABLES.explanationModel : AI_VARIABLES.assetModel
  const limitVariable =
    kind === 'explanation' ? AI_VARIABLES.explanationDailyLimit : AI_VARIABLES.assetDailyLimit
  const model = env[modelVariable]?.trim()
  if (!model || !apiKey) return { enabled: false }
  if (!MODEL_SLUG.test(model)) throw new Error(`${modelVariable} no es un slug de modelo válido.`)
  // `:free` endpoints log prompts and the client drops ZDR for them: test data only.
  if (model.endsWith(':free') && env.NODE_ENV === 'production')
    throw new Error(
      `${modelVariable}: los modelos :free no garantizan ZDR; no se usan en producción.`
    )
  const dailyLimit = limit(env[limitVariable], limitVariable, DEFAULT_LIMIT[kind])
  return dailyLimit === 0 ? { enabled: false } : { enabled: true, model, dailyLimit }
}

/** Pure: receives the environment instead of reading process.env. */
export function parseAiConfig(env: Record<string, string | undefined>): AiConfig {
  const apiKey = env[AI_VARIABLES.apiKey]?.trim() || null
  return {
    apiKey,
    explanation: parseUse(env, apiKey, 'explanation'),
    asset: parseUse(env, apiKey, 'asset'),
  }
}

export const aiConfig = (): AiConfig => parseAiConfig(process.env)

/** Per-organization AI control, kept in its subscription (collections/Subscriptions, group `ai`). */
export interface OrganizationAiSettings {
  suspended: boolean
  suspended_reason: string | null
  suspended_at: string | null
  explanation_daily_limit: number | null
  asset_daily_limit: number | null
}

export const DEFAULT_ORGANIZATION_AI: OrganizationAiSettings = {
  suspended: false,
  suspended_reason: null,
  suspended_at: null,
  explanation_daily_limit: null,
  asset_daily_limit: null,
}

/** Missing subscription or keys read as the defaults: not suspended, environment caps. */
export function normalizeOrganizationAi(raw: unknown): OrganizationAiSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<OrganizationAiSettings>
  const cap = (limit: unknown) => (typeof limit === 'number' ? limit : null)
  return {
    suspended: value.suspended === true,
    suspended_reason: value.suspended_reason ?? null,
    suspended_at: value.suspended_at ?? null,
    explanation_daily_limit: cap(value.explanation_daily_limit),
    asset_daily_limit: cap(value.asset_daily_limit),
  }
}

/** Platform-wide default caps (global `ai-settings`); null means the environment cap. */
export interface PlatformAiDefaults {
  explanation_daily_limit: number | null
  asset_daily_limit: number | null
}

export const NO_PLATFORM_DEFAULTS: PlatformAiDefaults = {
  explanation_daily_limit: null,
  asset_daily_limit: null,
}

/**
 * The configuration that applies to one organization. A cap is the organization's own, else the
 * platform default, else the environment one; suspension turns both uses off. It never turns on
 * what the environment leaves off. Idempotent.
 */
export function aiConfigFor(
  config: AiConfig,
  settings: OrganizationAiSettings,
  defaults: PlatformAiDefaults = NO_PLATFORM_DEFAULTS
): AiConfig {
  const apply = (use: AiUseConfig, own: number | null, platform: number | null): AiUseConfig => {
    if (!use.enabled || settings.suspended) return { enabled: false }
    const dailyLimit = own ?? platform ?? use.dailyLimit
    return dailyLimit === 0 ? { enabled: false } : { ...use, dailyLimit }
  }
  return {
    apiKey: config.apiKey,
    explanation: apply(
      config.explanation,
      settings.explanation_daily_limit,
      defaults.explanation_daily_limit
    ),
    asset: apply(config.asset, settings.asset_daily_limit, defaults.asset_daily_limit),
  }
}

export async function platformAiDefaults(payload: Payload): Promise<PlatformAiDefaults> {
  const global = await payload.findGlobal({ slug: 'ai-settings', overrideAccess: true, depth: 0 })
  const cap = (value: unknown) => (typeof value === 'number' ? value : null)
  return {
    explanation_daily_limit: cap(global.explanation_daily_limit),
    asset_daily_limit: cap(global.asset_daily_limit),
  }
}

export async function organizationAiSettings(
  payload: Payload,
  organizationId: string
): Promise<OrganizationAiSettings> {
  const result = await payload.find({
    collection: 'subscriptions',
    where: { organization: { equals: organizationId } },
    overrideAccess: true,
    depth: 0,
    limit: 1,
    select: { ai: true },
  })
  return normalizeOrganizationAi(result.docs[0]?.ai)
}

/** aiConfigFor with the organization's stored settings and the platform defaults. */
export const organizationAiConfig = async (
  payload: Payload,
  organizationId: string,
  config: AiConfig = aiConfig()
) => {
  const [settings, defaults] = await Promise.all([
    organizationAiSettings(payload, organizationId),
    platformAiDefaults(payload),
  ])
  return aiConfigFor(config, settings, defaults)
}
