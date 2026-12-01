import JSZip from 'jszip'
import {
  AgentArtifactError,
  filesystemAgentArtifactSource,
  type AgentArtifactSource,
  type AgentPlatform,
} from './agent-artifact-source'

export { isAgentPlatform, type AgentPlatform } from './agent-artifact-source'

export interface AgentPackageConfig {
  agentId: string
  platformToken: string
  platformUrl: string
  heartbeatUrl: string
  platform: AgentPlatform
}

const EXPECTED_EXECUTABLE: Record<AgentPlatform, string> = {
  posix: 'siam-agent/siam-agent',
  windows: 'siam-agent/siam-agent.exe',
}

function isUnsafeZipPath(rawName: string): boolean {
  return (
    rawName.startsWith('/') ||
    rawName.includes('\\') ||
    /^[A-Za-z]:/.test(rawName) ||
    rawName.split('/').includes('..')
  )
}

function isEnvEntry(name: string): boolean {
  const normalized = name.replace(/\/+$/, '').toLowerCase()
  return normalized === '.env' || normalized.endsWith('/.env')
}

function generatedEnv(config: AgentPackageConfig): string {
  const content = [
    `AGENT_ID=${config.agentId}`,
    `PLATFORM_TOKEN=${config.platformToken}`,
    `PLATFORM_URL=${config.platformUrl}`,
    `HEARTBEAT_URL=${config.heartbeatUrl}`,
    '',
  ].join('\n')
  return config.platform === 'windows' ? content.replace(/\n/g, '\r\n') : content
}

export async function buildAgentPackage(
  config: AgentPackageConfig,
  source: AgentArtifactSource = filesystemAgentArtifactSource
): Promise<Uint8Array> {
  const baseBytes = await source.getBaseZip(config.platform)

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(baseBytes, { checkCRC32: false })
  } catch (cause) {
    throw new AgentArtifactError('El ZIP base del agente es inválido o está corrupto', { cause })
  }

  const expectedExecutable = EXPECTED_EXECUTABLE[config.platform]
  const executable = zip.files[expectedExecutable]
  if (!executable || executable.dir) {
    throw new AgentArtifactError(
      `El ZIP base del agente para ${config.platform} no contiene el ejecutable esperado: ${expectedExecutable}`
    )
  }

  for (const entry of Object.values(zip.files)) {
    const rawName = (entry as { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name
    if (isUnsafeZipPath(rawName)) {
      throw new AgentArtifactError(`Ruta no permitida en el ZIP base del agente: ${rawName}`)
    }
    if (isEnvEntry(entry.name)) {
      zip.remove(entry.name)
    }
  }

  zip.file('siam-agent/.env', generatedEnv(config), { unixPermissions: '100600' })

  // ponytail: JSZip mantiene en memoria el ZIP base y el generado (~2–3× el tamaño del ZIP base
  // por descarga concurrente); para MVP con paquetes ≤ 40 MB y descargas administrativas alcanza —
  // migrar a streaming o URLs presignadas si crece el tamaño o la concurrencia.
  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    platform: config.platform === 'windows' ? 'DOS' : 'UNIX',
  })
}
