// Empaqueta el grounding de documentation/grounding-md en domain/ai/grounding.generated.ts.
// El contenedor solo recibe management-system/, así que el texto que ve el LLM vive versionado acá.
// Uso: pnpm generate:grounding (después de editar cualquier ficha).
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
export const GROUNDING_SOURCE_DIR = path.resolve(root, '../../documentation/grounding-md')
export const GROUNDING_OUTPUT = path.resolve(root, '../domain/ai/grounding.generated.ts')

// Ficha por clave de RISK_CONTROLS_V2. Nunca investigacion-grounding.md ni ImplementaciónPráctica.
const CONTROL_FILES: Record<string, string> = {
  'A.5.9': 'A.5.9-Inventario-de-Informacion-y-Otros-Activos-Asociados.md',
  'A.5.12': 'A.5.12-Clasificacion-de-la-Informacion.md',
  'A.5.15': 'A.5.15-Control-de-Acceso.md',
  'A.5.25': 'A.5.25-Evaluacion-de-Eventos.md',
  'A.7.9': 'A.7.9a-A.7.9b-Seguridad-de-Activos-Fuera-de-Instalaciones.md',
  'A.8.1': 'A.8.1-A.8.19-Uso-de-Endpoints-e-Instalacion-de-Software.md',
  'A.8.19': 'A.8.1-A.8.19-Uso-de-Endpoints-e-Instalacion-de-Software.md',
  'A.8.2': 'A.8.2-Derechos-de-Acceso-Privilegiados.md',
  'A.8.5': 'A.8.5a-A.8.5b-Autenticacion-Segura-y-Bloqueo.md',
  'A.8.7': 'A.8.7a-A.8.7b-Proteccion-contra-el-Malware.md',
  'A.8.8': 'A.8.8-Gestion-de-Vulnerabilidades-Tecnicas.md',
  'A.8.9/A.8.20': 'A.8.9-A.8.20-Gestion-de-Configuracion-de-Red-y-Firmware.md',
  'A.8.20': 'A.8.9-A.8.20-Gestion-de-Configuracion-de-Red-y-Firmware.md',
  'A.8.13': 'A.8.13-Copias-de-Seguridad.md',
  'A.8.15': 'A.8.15-Registros-de-Eventos-Logs.md',
  'A.8.16': 'A.8.16-Actividades-de-Monitoreo.md',
  'A.8.21': 'A.8.21-Seguridad-de-los-Servicios-de-Red.md',
  'A.8.22': 'A.8.22-Segregacion-de-Redes.md',
}

const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8').trim()

/** Reglas Globales from §6 (rol del LLM) to the end (§7 convenciones). */
function rulesForLlm(dir: string): string {
  const text = read(dir, 'Reglas-Globales-Motor-Riesgo.md')
  const start = text.indexOf('\n## 6.')
  if (start < 0) throw new Error('Reglas-Globales-Motor-Riesgo.md ya no tiene la sección 6')
  return text.slice(start).trim()
}

export function buildGroundingModule(dir = GROUNDING_SOURCE_DIR): string {
  const common = [
    rulesForLlm(dir),
    read(dir, 'Diccionario-Recomendaciones-Nivel-Madurez.md'),
    read(dir, 'Matriz-Impacto-en-el-Negocio.md'),
  ].join('\n\n---\n\n')
  const files = [...new Set(Object.values(CONTROL_FILES))].sort()
  const texts = Object.fromEntries(files.map(file => [file, read(dir, file)]))
  const controls = CONTROL_FILES
  const version = createHash('sha256')
    .update(JSON.stringify({ common, texts, controls }))
    .digest('hex')
    .slice(0, 16)
  return `// GENERADO por scripts/generate-grounding.ts desde documentation/grounding-md. No editar a mano.

export const GROUNDING_VERSION = ${JSON.stringify(version)}

export const GROUNDING_COMMON = ${JSON.stringify(common)}

const TEXTS: Record<string, string> = ${JSON.stringify(texts, null, 2)}

const CONTROL_FILE: Record<string, string> = ${JSON.stringify(controls, null, 2)}

/** Ficha of a RISK_CONTROLS_V2 key, or null if it has none. */
export const groundingForControl = (key: string): string | null =>
  CONTROL_FILE[key] ? TEXTS[CONTROL_FILE[key]] : null
`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(GROUNDING_OUTPUT, buildGroundingModule())
  console.log(`Grounding escrito en ${path.relative(process.cwd(), GROUNDING_OUTPUT)}`)
}
