import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { AiError, chatJson, repairMessage, type ChatJsonDeps } from './openrouter'
import { aiConfigFor, normalizeOrganizationAi, parseAiConfig } from './config'

const Schema = z.object({ answer: z.string().max(20) })

function reply(
  content: string,
  finish = 'stop',
  usage = { prompt_tokens: 10, completion_tokens: 5, cost: 0.001 }
) {
  return new Response(
    JSON.stringify({
      id: 'gen-1',
      choices: [{ finish_reason: finish, message: { content } }],
      usage,
    }),
    { status: 200 }
  )
}

function deps(responses: Array<Response | Error>) {
  const calls: Array<{ body: Record<string, unknown>; signal: AbortSignal }> = []
  const sleeps: number[] = []
  const value: ChatJsonDeps = {
    fetch: async (_url, init) => {
      calls.push({ body: JSON.parse(String(init?.body)), signal: init!.signal! })
      const next = responses.shift()
      if (!next) throw new Error('no more responses')
      if (next instanceof Error) throw next
      return next
    },
    sleep: async ms => {
      sleeps.push(ms)
    },
    timeoutMs: 1000,
  }
  return { value, calls, sleeps }
}

const input = {
  apiKey: 'k',
  model: 'vendor/model',
  system: 's',
  user: 'u',
  schemaName: 'answer',
  schema: Schema,
  maxTokens: 100,
}

test('chatJson: exige ZDR y salida estricta en cada request', async () => {
  const { value, calls } = deps([reply('{"answer":"ok"}')])
  const result = await chatJson(input, value)
  assert.deepEqual(result.output, { answer: 'ok' })
  assert.deepEqual(calls[0].body.provider, {
    data_collection: 'deny',
    zdr: true,
    require_parameters: true,
  })
  const format = calls[0].body.response_format as {
    json_schema: { strict: boolean; schema: object }
  }
  assert.equal(format.json_schema.strict, true)
  assert.equal(JSON.stringify(format.json_schema.schema).includes('maxLength'), false)
  assert.deepEqual(result.usage, {
    tokens_in: 10,
    tokens_out: 5,
    cost: 0.001,
    generation_id: 'gen-1',
  })
})

test('chatJson: 429 reintenta una vez con backoff y una señal nueva', async () => {
  const { value, calls, sleeps } = deps([
    new Response('', { status: 429 }),
    reply('{"answer":"ok"}'),
  ])
  await chatJson(input, value)
  assert.equal(calls.length, 2)
  assert.equal(sleeps.length, 1)
  assert.notEqual(calls[0].signal, calls[1].signal)
})

test('chatJson: 429 dos veces es rate_limited', async () => {
  const { value } = deps([new Response('', { status: 429 }), new Response('', { status: 429 })])
  await assert.rejects(chatJson(input, value), (error: AiError) => error.kind === 'rate_limited')
})

test('chatJson: 404 es no_compliant_provider y no reintenta', async () => {
  const { value, calls } = deps([new Response('', { status: 404 })])
  await assert.rejects(
    chatJson(input, value),
    (error: AiError) => error.kind === 'no_compliant_provider'
  )
  assert.equal(calls.length, 1)
})

test('chatJson: 401, 402 y 403 son account y no reintentan', async () => {
  for (const status of [401, 402, 403]) {
    const { value, calls } = deps([new Response('', { status })])
    await assert.rejects(chatJson(input, value), (error: AiError) => error.kind === 'account')
    assert.equal(calls.length, 1)
  }
})

test('chatJson: timeout se normaliza', async () => {
  const timeout = new DOMException('timed out', 'TimeoutError')
  const { value } = deps([timeout, timeout])
  await assert.rejects(chatJson(input, value), (error: AiError) => error.kind === 'timeout')
})

test('chatJson: truncamiento reintenta con el doble de max_tokens y suma el uso', async () => {
  const { value, calls } = deps([reply('{"ans', 'length'), reply('{"answer":"ok"}')])
  const result = await chatJson(input, value)
  assert.equal(calls[1].body.max_tokens, 200)
  assert.equal(result.usage.tokens_in, 20)
})

test('chatJson: razonamiento que agota max_tokens sin contenido también es truncamiento', async () => {
  const { value, calls } = deps([reply('', 'length'), reply('{"answer":"ok"}')])
  assert.deepEqual((await chatJson(input, value)).output, { answer: 'ok' })
  assert.equal(calls[1].body.max_tokens, 200)
})

test('chatJson: JSON inválido reintenta una vez y después es invalid_output', async () => {
  const { value } = deps([reply('no json'), reply('{"answer":1}')])
  await assert.rejects(chatJson(input, value), (error: AiError) => error.kind === 'invalid_output')
})

test('chatJson: la validación semántica rechaza con validation_failed', async () => {
  const { value } = deps([reply('{"answer":"x"}'), reply('{"answer":"x"}')])
  await assert.rejects(
    chatJson({ ...input, validate: () => 'no' }, value),
    (error: AiError) => error.kind === 'validation_failed' && error.usage.tokens_in === 20
  )
})

test('chatJson: la reparación devuelve la respuesta rechazada y el motivo al modelo', async () => {
  const { value, calls } = deps([reply('{"answer":"mal"}'), reply('{"answer":"bien"}')])
  const result = await chatJson(
    { ...input, validate: output => (output.answer === 'mal' ? 'dice «mal»' : null) },
    value
  )
  assert.deepEqual(result.output, { answer: 'bien' })
  assert.equal(result.repaired, true)
  assert.equal((calls[0].body.messages as unknown[]).length, 2)
  assert.deepEqual(calls[1].body.messages, [
    { role: 'system', content: 's' },
    { role: 'user', content: 'u' },
    { role: 'assistant', content: '{"answer":"mal"}' },
    { role: 'user', content: repairMessage('dice «mal»') },
  ])
})

test('parseAiConfig: cada uso apagado sin modelo o sin clave', () => {
  assert.deepEqual(parseAiConfig({}).explanation, { enabled: false })
  assert.deepEqual(parseAiConfig({ SIAM_AI_EXPLANATION_MODEL: 'a/b' }).explanation, {
    enabled: false,
  })
  const config = parseAiConfig({ OPENROUTER_API_KEY: 'k', SIAM_AI_EXPLANATION_MODEL: 'a/b' })
  assert.deepEqual(config.explanation, { enabled: true, model: 'a/b', dailyLimit: 30 })
  assert.deepEqual(config.asset, { enabled: false })
})

test('parseAiConfig: topes separados y validados', () => {
  const config = parseAiConfig({
    OPENROUTER_API_KEY: 'k',
    SIAM_AI_EXPLANATION_MODEL: 'a/b',
    SIAM_AI_ASSET_MODEL: 'a/c:free',
    SIAM_AI_ASSET_DAILY_LIMIT: '5',
  })
  assert.deepEqual(config.asset, { enabled: true, model: 'a/c:free', dailyLimit: 5 })
  assert.throws(() =>
    parseAiConfig({
      OPENROUTER_API_KEY: 'k',
      SIAM_AI_ASSET_MODEL: 'a/b',
      SIAM_AI_ASSET_DAILY_LIMIT: 'x',
    })
  )
  assert.throws(() => parseAiConfig({ OPENROUTER_API_KEY: 'k', SIAM_AI_ASSET_MODEL: 'nope' }))
})

test('chatJson y parseAiConfig: un slug :free omite ZDR, solo fuera de producción', async () => {
  const { value, calls } = deps([reply('{"answer":"ok"}')])
  await chatJson({ ...input, model: 'vendor/model:free' }, value)
  assert.deepEqual(calls[0].body.provider, {})
  const env = { OPENROUTER_API_KEY: 'k', SIAM_AI_EXPLANATION_MODEL: 'a/b:free' }
  assert.equal(parseAiConfig(env).explanation.enabled, true)
  assert.throws(() => parseAiConfig({ ...env, NODE_ENV: 'production' }), /producción/)
})

test('aiConfigFor: suspensión, topes propios y nunca habilita lo que el entorno apaga', () => {
  const config = parseAiConfig({
    OPENROUTER_API_KEY: 'k',
    SIAM_AI_EXPLANATION_MODEL: 'a/b',
  })
  const settings = normalizeOrganizationAi(undefined)
  assert.deepEqual(aiConfigFor(config, settings), config)
  const suspended = aiConfigFor(config, { ...settings, suspended: true })
  assert.deepEqual(
    [suspended.explanation, suspended.asset],
    [{ enabled: false }, { enabled: false }]
  )
  const own = aiConfigFor(config, { ...settings, explanation_daily_limit: 5, asset_daily_limit: 9 })
  assert.deepEqual(own.explanation, { enabled: true, model: 'a/b', dailyLimit: 5 })
  assert.deepEqual(own.asset, { enabled: false })
  assert.deepEqual(aiConfigFor(config, { ...settings, explanation_daily_limit: 0 }).explanation, {
    enabled: false,
  })
  assert.deepEqual(aiConfigFor(own, { ...settings, explanation_daily_limit: 5 }), own)
})

test('aiConfigFor: tope propio, si no el por defecto de la plataforma, si no el del entorno', () => {
  const config = parseAiConfig({ OPENROUTER_API_KEY: 'k', SIAM_AI_EXPLANATION_MODEL: 'a/b' })
  const settings = normalizeOrganizationAi(undefined)
  const defaults = { explanation_daily_limit: 12, asset_daily_limit: 7 }
  const limit = (own: number | null) =>
    aiConfigFor(config, { ...settings, explanation_daily_limit: own }, defaults).explanation
  assert.deepEqual(limit(null), { enabled: true, model: 'a/b', dailyLimit: 12 })
  assert.deepEqual(limit(3), { enabled: true, model: 'a/b', dailyLimit: 3 })
  // The platform default never turns on a use the environment leaves off.
  assert.deepEqual(aiConfigFor(config, settings, defaults).asset, { enabled: false })
})
