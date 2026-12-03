import fs from 'node:fs/promises'
import path from 'node:path'

// SO destino del paquete — no confundir con la "plataforma" SIAM de platformUrl/platformToken.
export type AgentPlatform = 'posix' | 'windows'

const AGENT_PLATFORMS: readonly string[] = ['posix', 'windows']

export function isAgentPlatform(value: unknown): value is AgentPlatform {
  return typeof value === 'string' && AGENT_PLATFORMS.includes(value)
}

export class AgentArtifactError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'AgentArtifactError'
  }
}

export interface AgentArtifactSource {
  getBaseZip(platform: AgentPlatform): Promise<Uint8Array>
}

const RELEASE_PREFIX = 'siam-agent-'

const PLATFORM_SUFFIX: Record<AgentPlatform, string> = {
  posix: '-linux-x64.zip',
  windows: '-windows-x64.zip',
}

function artifactRoot(): string {
  return process.env.SCANNER_SOURCE_ROOT || path.resolve(process.cwd(), 'scanner-releases')
}

// ponytail: implementación única en filesystem sin factory ni switch de proveedores; cuando se
// conecte un segundo origen (p. ej. object storage/bucket), reemplazar o seleccionar acá el
// default que consume buildAgentPackage.
export const filesystemAgentArtifactSource: AgentArtifactSource = {
  async getBaseZip(platform) {
    const root = artifactRoot()
    const suffix = PLATFORM_SUFFIX[platform]

    let entries: string[]
    try {
      entries = await fs.readdir(root)
    } catch (cause) {
      throw new AgentArtifactError(`No se pudo leer el directorio de artefactos: ${root}`, {
        cause,
      })
    }

    const matches = entries.filter(
      name => name.startsWith(RELEASE_PREFIX) && name.endsWith(suffix)
    )
    if (matches.length === 0) {
      throw new AgentArtifactError(
        `No se encontró el ZIP base del agente (${RELEASE_PREFIX}*${suffix}) en ${root}`
      )
    }
    if (matches.length > 1) {
      throw new AgentArtifactError(
        `Se encontraron múltiples ZIPs base para ${platform} en ${root}: ${matches.sort().join(', ')}`
      )
    }

    const filePath = path.join(root, matches[0])
    let stat: Awaited<ReturnType<typeof fs.lstat>>
    try {
      stat = await fs.lstat(filePath)
    } catch (cause) {
      throw new AgentArtifactError(`No se pudo inspeccionar el artefacto del agente: ${filePath}`, {
        cause,
      })
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new AgentArtifactError(
        `El artefacto del agente debe ser un archivo regular (no symlink ni directorio): ${filePath}`
      )
    }

    try {
      const buffer = await fs.readFile(filePath)
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    } catch (cause) {
      throw new AgentArtifactError(`No se pudo leer el artefacto del agente: ${filePath}`, {
        cause,
      })
    }
  },
}
