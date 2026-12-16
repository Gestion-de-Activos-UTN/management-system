import { z } from 'zod'

// Shape and coherence of an AI explanation (documentation/planes/capa-llm §1.5.4). Figures come
// from the engine, beside the text: the model never writes the index, coverage, priority or how
// many assets are affected (counts are outside the fingerprint, so such a text would go stale
// silently). Legit numbers such as «ISO 27001», «2FA», «TLS 1.2» or «cada 90 días» stay allowed.
//
// Lenient on purpose (the UI labels the text «Puede contener errores»): a bad consequence or action
// is dropped alone; only a bad summary or «por qué», or a required motive left unexplained, rejects
// the answer. Lengths and counts are enforced here, not in the schema, for the same reason.

const Text = z.string().min(1).max(2000)

/** What the model returns: one block per motive it received, by id. */
export const ExplanationSchema = z.object({
  resumen: Text,
  motivos: z
    .array(
      z.object({
        id: z.string().min(1).max(8),
        por_que: Text,
        consecuencias: z.array(Text).min(1).max(10),
        acciones: z.array(Text).min(1).max(10),
      })
    )
    .min(1)
    .max(20),
})
export type Explanation = z.infer<typeof ExplanationSchema>

/** What SIAM stores and shows: the motive id replaced by the motive's identity (reasonIdentity). */
export interface StoredMotive {
  motivo: string
  por_que: string
  consecuencias: string[]
  acciones: string[]
}
export interface StoredExplanation {
  resumen: string
  motivos: StoredMotive[]
}

export const LIMITS = { resumen: 500, por_que: 900, item: 320, items: 3 } as const

export interface ExplanationRules {
  /** Control keys the text may name. */
  controls: readonly string[]
  /** Motive ids sent to the model; the required ones (priority Media or more) must be explained. */
  motives: readonly { id: string; required: boolean }[]
  /** Norm and article numbers the grounding cites (citationNumbers), the only ones allowed. */
  citations: ReadonlySet<string>
}

const CONTROL_MENTION = /\bA\.\d+\.\d+[ab]?\b/g
const METRIC_WORD =
  /^(índice|indice|cobertura|prioridad|importancia|puntos?|puntaje|deficiencia|deficiencias|porcentaje)$/i
const ASSET_COUNT =
  /\b\d+\s+(?:de\s+(?:sus|los|las)\s+)?(?:equipos?|activos?|dispositivos?|servidor(?:es)?|computadoras?|pcs?|notebooks?|tel[eé]fonos?|celulares?|m[oó]viles?|impresoras?|routers?|gateways?|switch(?:es)?|puntos de acceso|repositorios?|licencias?|cuentas?|usuarios?|oficinas?|servicios?|puertos?)\b/i
// Citations: «Ley 25.326», «Ley N° 25326», «Resolución 47/2018», «art. 9», «artículos 9, 10 bis y 12»,
// «Ley de Protección de Datos Personales N° 25.326».
const NORM =
  '\\b(?:ley(?:es)?|decretos?|resoluci[oó]n(?:es)?|disposici[oó]n(?:es)?|art[ií]culos?|arts?\\.)'
const NUMBER = '(?:\\d[\\d./]*\\d|\\d)'
const MARK = '(?:n\\.?\\s*[°º]\\s*|nro\\.?\\s*|n[uú]mero\\s*)'
// Words between the norm and its number count only when the number looks like a norm's (marked,
// «25.326», «1558/2001» or five digits), never across a sentence or an ISO/IEC standard: «la ley
// exige conservar registros durante 90 días» is not a citation. The bound also keeps it linear.
const NAME = `(?:(?!\\biso\\b|\\biec\\b)[^\\d.;:\\n]){0,80}?(?=${MARK}\\d|\\d{1,2}\\.\\d{3}(?!\\d)|\\d{2,5}/\\d{2,4}(?!\\d)|\\d{5}(?!\\d))`
const BIS = '(?:\\s*(?:bis|ter))?'
// Next number of a list, unless it is something else: «artículo 9 y 30 días», «Ley 25.326, 2FA».
const NEXT = `\\s*(?:,\\s*(?:y\\s+)?|\\s(?:y|e|o|u|al?)\\s+)${MARK}?${NUMBER}(?![\\d\\p{L}]|\\s*(?:d[ií]as?|horas?|semanas?|mes(?:es)?|años?|minutos?)(?!\\p{L}))${BIS}`
const CITATION = new RegExp(
  `${NORM}\\s*(?:n\\.?\\s*)?(?:${NAME})?${MARK}?(${NUMBER}${BIS}(?:${NEXT})*)`,
  'giu'
)

/** Numbers of the norms and articles a text cites, without dots, slashes or spaces. */
export const citationNumbers = (text: string) =>
  [...text.matchAll(CITATION)].flatMap(match =>
    [...match[1].matchAll(new RegExp(NUMBER, 'g'))].map(([number]) => number.replace(/\D/g, ''))
  )

/** Why one piece of text cannot be shown, or null. */
export function textProblem(text: string, rules: Pick<ExplanationRules, 'controls' | 'citations'>) {
  const controls = new Set(rules.controls.flatMap(key => key.split('/')))
  for (const mention of text.match(CONTROL_MENTION) ?? [])
    if (!controls.has(mention.replace(/[ab]$/, '')))
      return `menciona un control que no recibió (${mention})`
  if (/\bCVE-\d/i.test(text)) return 'menciona un CVE'
  if (text.includes('%')) return 'incluye un porcentaje'
  if (ASSET_COUNT.test(text)) return 'incluye una cantidad de activos'
  for (const number of citationNumbers(text))
    if (!rules.citations.has(number)) return 'cita una norma o un artículo que no está en la ficha'
  // A number within three words of a metric is an engine figure written by the model.
  const words = text
    .replace(CONTROL_MENTION, ' ')
    .split(/[^\p{L}\p{N}.,]+/u)
    .filter(Boolean)
  for (let index = 0; index < words.length; index += 1) {
    if (!/^\d+([.,]\d+)?$/.test(words[index].replace(/[.,]$/, ''))) continue
    const near = words.slice(Math.max(0, index - 3), index + 4)
    if (near.some(word => METRIC_WORD.test(word.replace(/[.,]$/, ''))))
      return 'incluye una cifra calculada por el motor'
  }
  return null
}

/**
 * Cleans the answer: drops unknown or repeated motives and bad or extra consequences and actions.
 * `rejection` is set when what is left cannot be shown; it is the message for the repair attempt.
 */
export function checkExplanation(
  output: Explanation,
  rules: ExplanationRules
): { output: Explanation; rejection: string | null; dropped: number } {
  let dropped = 0
  const fail = (rejection: string) => ({ output, rejection, dropped })
  const summary = textProblem(output.resumen, rules)
  if (summary) return fail(`el resumen ${summary}`)
  if (output.resumen.length > LIMITS.resumen)
    return fail(`el resumen supera ${LIMITS.resumen} caracteres`)
  const known = new Set(rules.motives.map(motive => motive.id))
  const seen = new Set<string>()
  const motivos: Explanation['motivos'] = []
  for (const motive of output.motivos) {
    if (!known.has(motive.id) || seen.has(motive.id)) {
      dropped += 1
      continue
    }
    seen.add(motive.id)
    const why = textProblem(motive.por_que, rules)
    if (why) return fail(`el «por qué» de ${motive.id} ${why}`)
    if (motive.por_que.length > LIMITS.por_que)
      return fail(`el «por qué» de ${motive.id} supera ${LIMITS.por_que} caracteres`)
    const keep = (items: string[]) => {
      const good = items.filter(item => item.length <= LIMITS.item && !textProblem(item, rules))
      dropped += items.length - Math.min(good.length, LIMITS.items)
      return good.slice(0, LIMITS.items)
    }
    const consecuencias = keep(motive.consecuencias)
    const acciones = keep(motive.acciones)
    if (!consecuencias.length) return fail(`ninguna consecuencia de ${motive.id} es válida`)
    if (!acciones.length) return fail(`ninguna acción de ${motive.id} es válida`)
    motivos.push({ ...motive, consecuencias, acciones })
  }
  const missing = rules.motives.filter(motive => motive.required && !seen.has(motive.id))
  if (missing.length) return fail(`falta explicar ${missing.map(motive => motive.id).join(', ')}`)
  if (!motivos.length) return fail('no explica ningún motivo recibido')
  return { output: { resumen: output.resumen, motivos }, rejection: null, dropped }
}
