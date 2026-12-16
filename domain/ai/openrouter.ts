import { z } from 'zod'

// Single OpenRouter call (documentation/planes/capa-llm, «Patrón técnico»). Plain fetch: one POST,
// no SDK. Every request demands providers that neither retain nor train on the data (zdr +
// data_collection deny) and support strict output; a model without such endpoints fails with
// no_compliant_provider. Only exception: a `:free` slug, which config.ts refuses in production
// (free endpoints log prompts and lack strict output; for test data only, Zod still validates).

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
// Jobs only, never a page: an explanation per motive takes a reasoning model well over 30 s.
const TIMEOUT_MS = 60_000
const BACKOFF_MS = 2_000
const MAX_RETRY_AFTER_MS = 10_000

export const AI_ERROR_KINDS = [
  'rate_limited',
  'no_compliant_provider',
  'timeout',
  'upstream',
  'account',
  'invalid_output',
  'validation_failed',
] as const
export type AiErrorKind = (typeof AI_ERROR_KINDS)[number]

/**
 * Retried on the next job run. The rest block the same fingerprint: content failures 24 h,
 * `account` (401/402/403: key invalid, no credit, key limit) 1 h, so adding credit recovers alone.
 */
export const TRANSIENT_AI_ERRORS: ReadonlySet<AiErrorKind> = new Set([
  'rate_limited',
  'no_compliant_provider',
  'timeout',
  'upstream',
])

/**
 * Failures of the key or the model, not of the content: every further request of the same job
 * fails the same way. Holds because each job uses one model for every organization (config.ts,
 * SIAM_AI_<USE>_MODEL); a per-organization model would need no_compliant_provider to skip only
 * that model's organizations.
 */
export const KEY_LEVEL_AI_ERRORS: ReadonlySet<AiErrorKind> = new Set([
  'account',
  'no_compliant_provider',
])

export interface AiUsage {
  tokens_in: number
  tokens_out: number
  cost: number
  generation_id: string | null
}

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly usage: AiUsage
  ) {
    super(message)
    this.name = 'AiError'
  }
}

export interface ChatJsonInput<T> {
  apiKey: string
  model: string
  system: string
  user: string
  schemaName: string
  schema: z.ZodType<T>
  maxTokens: number
  /**
   * Semantic check after the shape: returns the reason it is rejected, or null. The reason goes
   * back to the model in the repair attempt, so it is written for it (in Spanish).
   */
  validate?: (output: T) => string | null
}

export interface ChatJsonDeps {
  fetch: typeof fetch
  sleep: (ms: number) => Promise<void>
  timeoutMs: number
}

const defaultDeps: ChatJsonDeps = {
  fetch: (...args) => globalThis.fetch(...args),
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  timeoutMs: TIMEOUT_MS,
}

// Strict structured output rejects some keywords on some providers; Zod still enforces lengths.
const UNSUPPORTED_KEYWORDS = new Set(['$schema', 'maxLength', 'minLength', 'maxItems', 'minItems'])
function strictJsonSchema(schema: z.ZodType): unknown {
  const strip = (node: unknown): unknown =>
    Array.isArray(node)
      ? node.map(strip)
      : node && typeof node === 'object'
        ? Object.fromEntries(
            Object.entries(node)
              .filter(([key]) => !UNSUPPORTED_KEYWORDS.has(key))
              .map(([key, value]) => [key, strip(value)])
          )
        : node
  return strip(z.toJSONSchema(schema))
}

const ResponseSchema = z.object({
  id: z.string().optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable().optional(),
        message: z.object({ content: z.string().nullable().optional() }).optional(),
      })
    )
    .optional(),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      cost: z.number().optional(),
    })
    .optional(),
})

function statusKind(status: number): AiErrorKind {
  if (status === 404) return 'no_compliant_provider'
  if (status === 401 || status === 402 || status === 403) return 'account'
  if (status === 429) return 'rate_limited'
  return 'upstream'
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS)
    : BACKOFF_MS
}

/** Second turn of a rejected answer: the model sees what it said and why it was rejected. */
export const repairMessage = (reason: string) =>
  `Tu respuesta anterior fue rechazada: ${reason}. Devuelve el JSON completo de nuevo, corrigiendo solo eso y respetando todas las reglas.`

/**
 * Calls the model once, with at most one retry per failure class: transient (backoff), truncation
 * (double max_tokens) and invalid or rejected output. The content retry is a targeted repair: the
 * rejected answer and its reason go back as conversation turns. Usage accumulates across attempts,
 * so the stored cost is what was really spent.
 */
export async function chatJson<T>(
  input: ChatJsonInput<T>,
  deps: ChatJsonDeps = defaultDeps
): Promise<{ output: T; usage: AiUsage; repaired: boolean }> {
  const usage: AiUsage = { tokens_in: 0, tokens_out: 0, cost: 0, generation_id: null }
  const responseFormat = {
    type: 'json_schema',
    json_schema: { name: input.schemaName, strict: true, schema: strictJsonSchema(input.schema) },
  }
  let maxTokens = input.maxTokens
  const retried = { transient: false, truncated: false, content: false }
  let repair: { answer: string; reason: string } | null = null

  for (;;) {
    let failure: { kind: AiErrorKind; message: string; waitMs?: number }
    try {
      const response = await deps.fetch(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: input.model,
          temperature: 0.2,
          max_tokens: maxTokens,
          response_format: responseFormat,
          provider: input.model.endsWith(':free')
            ? {}
            : { data_collection: 'deny', zdr: true, require_parameters: true },
          usage: { include: true },
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.user },
            ...(repair
              ? [
                  { role: 'assistant', content: repair.answer },
                  { role: 'user', content: repairMessage(repair.reason) },
                ]
              : []),
          ],
        }),
        // A new signal per attempt: an expired one would abort the retry immediately.
        signal: AbortSignal.timeout(deps.timeoutMs),
      })
      if (!response.ok) {
        // The body may echo the request; only the status is kept.
        await response.body?.cancel().catch(() => undefined)
        failure = {
          kind: statusKind(response.status),
          message: `OpenRouter respondió ${response.status}`,
          waitMs: retryAfterMs(response),
        }
      } else {
        const body = ResponseSchema.safeParse(await response.json())
        if (!body.success) {
          failure = { kind: 'upstream', message: 'Respuesta de OpenRouter con forma inesperada' }
        } else {
          usage.tokens_in += body.data.usage?.prompt_tokens ?? 0
          usage.tokens_out += body.data.usage?.completion_tokens ?? 0
          usage.cost += body.data.usage?.cost ?? 0
          usage.generation_id = body.data.id ?? usage.generation_id
          const choice = body.data.choices?.[0]
          // Length first: a reasoning model can spend the whole budget and return no content.
          if (choice?.finish_reason === 'length') {
            if (retried.truncated)
              throw new AiError('invalid_output', 'Respuesta truncada dos veces', usage)
            retried.truncated = true
            maxTokens *= 2
            continue
          } else if (!choice?.message?.content) {
            failure = { kind: 'upstream', message: 'Respuesta sin contenido' }
          } else {
            const parsed = parseJson(choice.message.content)
            const shape = parsed === undefined ? null : input.schema.safeParse(parsed)
            let rejection: { kind: AiErrorKind; message: string }
            if (!shape?.success) {
              rejection = {
                kind: 'invalid_output',
                message: 'no es JSON válido o no respeta el esquema pedido',
              }
            } else {
              const reason = input.validate?.(shape.data)
              if (!reason) return { output: shape.data, usage, repaired: retried.content }
              rejection = { kind: 'validation_failed', message: reason }
            }
            if (retried.content) throw new AiError(rejection.kind, rejection.message, usage)
            retried.content = true
            repair = { answer: choice.message.content, reason: rejection.message }
            continue
          }
        }
      }
    } catch (error) {
      if (error instanceof AiError) throw error
      const name = error instanceof Error ? error.name : ''
      failure =
        name === 'TimeoutError' || name === 'AbortError'
          ? { kind: 'timeout', message: 'OpenRouter no respondió a tiempo' }
          : { kind: 'upstream', message: 'No se pudo conectar con OpenRouter' }
    }
    // 404 means no endpoint meets the data policy right now: retrying immediately will not help.
    if (retried.transient || failure.kind === 'no_compliant_provider' || failure.kind === 'account')
      throw new AiError(failure.kind, failure.message, usage)
    retried.transient = true
    await deps.sleep(failure.waitMs ?? BACKOFF_MS)
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
