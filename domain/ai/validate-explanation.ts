import { z } from 'zod'

// Shape and coherence of an AI explanation (documentation/planes/capa-llm §1.5.4). Figures come
// from the engine, beside the text: the model never writes the index, coverage, priority or how
// many assets are affected (counts are outside the fingerprint, so such a text would go stale
// silently). Legit numbers such as «ISO 27001», «2FA», «TLS 1.2» or «cada 90 días» stay allowed.

export const ExplanationSchema = z.object({
  resumen: z.string().min(1).max(400),
  por_que: z.string().min(1).max(900),
  consecuencias: z.array(z.string().min(1).max(300)).min(1).max(4),
  acciones: z.array(z.string().min(1).max(300)).min(1).max(5),
})
export type Explanation = z.infer<typeof ExplanationSchema>

const CONTROL_MENTION = /\bA\.\d+\.\d+[ab]?\b/g
const METRIC_WORD =
  /^(índice|indice|cobertura|prioridad|importancia|puntos?|puntaje|deficiencia|deficiencias|porcentaje)$/i
const ASSET_COUNT =
  /\b\d+\s+(?:de\s+(?:sus|los|las)\s+)?(?:equipos?|activos?|dispositivos?|servidor(?:es)?|computadoras?|pcs?|notebooks?|tel[eé]fonos?|celulares?|m[oó]viles?|impresoras?|routers?|gateways?|switch(?:es)?|puntos de acceso|repositorios?|licencias?|cuentas?|usuarios?|oficinas?|servicios?|puertos?)\b/i

/** The reason the text is rejected, or null when it can be shown. */
export function validateExplanation(
  output: Explanation,
  allowed: { controls: readonly string[] }
): string | null {
  const text = [output.resumen, output.por_que, ...output.consecuencias, ...output.acciones].join(
    '\n'
  )
  const controls = new Set(allowed.controls.flatMap(key => key.split('/')))
  for (const mention of text.match(CONTROL_MENTION) ?? [])
    if (!controls.has(mention.replace(/[ab]$/, '')))
      return `Menciona un control que no recibió (${mention})`
  if (/\bCVE-\d/i.test(text)) return 'Menciona un CVE'
  if (text.includes('%')) return 'Incluye un porcentaje'
  if (ASSET_COUNT.test(text)) return 'Incluye una cantidad de activos'
  // A number within three words of a metric is an engine figure written by the model.
  const words = text
    .replace(CONTROL_MENTION, ' ')
    .split(/[^\p{L}\p{N}.,]+/u)
    .filter(Boolean)
  for (let index = 0; index < words.length; index += 1) {
    if (!/^\d+([.,]\d+)?$/.test(words[index].replace(/[.,]$/, ''))) continue
    const near = words.slice(Math.max(0, index - 3), index + 4)
    if (near.some(word => METRIC_WORD.test(word.replace(/[.,]$/, ''))))
      return 'Incluye una cifra calculada por el motor'
  }
  return null
}
