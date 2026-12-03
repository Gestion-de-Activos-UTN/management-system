import { test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { AgentArtifactError, type AgentArtifactSource } from './agent-artifact-source'
import { buildAgentPackage, isAgentPlatform, type AgentPlatform } from './buildAgentPackage'

const BASE_CONFIG = {
  agentId: 'agent-00000000-0000-0000-0000-000000000000',
  platformToken: 'token-de-prueba',
  platformUrl: 'http://localhost/api/v1/reports',
  heartbeatUrl: 'http://localhost/api/v1/heartbeat',
}

async function makePosixBaseZip(customize?: (zip: JSZip) => void): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('siam-agent/siam-agent', '#!/bin/sh\necho ok\n', { unixPermissions: '100755' })
  zip.file('siam-agent/siam-scan-local', '#!/bin/sh\necho scan\n', { unixPermissions: '100755' })
  zip.file('siam-agent/_internal/libtest.so', 'libtest-binary', { unixPermissions: '100644' })
  zip.file('siam-agent/_internal/libtest.so.1', 'libtest.so', { unixPermissions: '120777' })
  zip.file('siam-agent/README.md', '# SIAM Agent Linux (release)\n', { unixPermissions: '100644' })
  customize?.(zip)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', platform: 'UNIX' })
}

async function makeWindowsBaseZip(customize?: (zip: JSZip) => void): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('siam-agent/siam-agent.exe', 'MZ-binary')
  zip.file('siam-agent/start-agent.cmd', '@echo off\r\n"%~dp0siam-agent.exe" %*\r\n')
  zip.file('siam-agent/README.md', '# SIAM Agent Windows (release)\r\n')
  customize?.(zip)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', platform: 'DOS' })
}

function memorySource(bytes: Uint8Array): AgentArtifactSource {
  return {
    async getBaseZip() {
      return bytes
    },
  }
}

function fileNames(zip: JSZip): string[] {
  return Object.values(zip.files)
    .filter(entry => !entry.dir)
    .map(entry => entry.name)
    .sort()
}

// Reemplaza un nombre ASCII de igual longitud directo en los bytes del ZIP (Local File Header +
// Central Directory) para probar entradas maliciosas reales sin depender de si JSZip sanitiza
// rutas al construir el ZIP.
function patchZipEntryName(
  bytes: Uint8Array,
  placeholder: string,
  replacement: string
): Uint8Array {
  const from = Buffer.from(placeholder, 'utf8')
  const to = Buffer.from(replacement, 'utf8')
  assert.equal(from.length, to.length)

  const copy = Buffer.from(bytes)
  let replacements = 0
  let offset = 0
  while (true) {
    const idx = copy.indexOf(from, offset)
    if (idx === -1) break
    to.copy(copy, idx)
    replacements += 1
    offset = idx + from.length
  }
  assert.equal(replacements, 2, `Se esperaban 2 cabeceras ZIP para ${replacement}`)
  return new Uint8Array(copy.buffer, copy.byteOffset, copy.byteLength)
}

test('buildAgentPackage: preserva el árbol siam-agent/ y README.md del ZIP base en posix y windows', async () => {
  const posixOut = await JSZip.loadAsync(
    await buildAgentPackage(
      { ...BASE_CONFIG, platform: 'posix' },
      memorySource(await makePosixBaseZip())
    )
  )
  assert.deepEqual(fileNames(posixOut), [
    'siam-agent/.env',
    'siam-agent/README.md',
    'siam-agent/_internal/libtest.so',
    'siam-agent/_internal/libtest.so.1',
    'siam-agent/siam-agent',
    'siam-agent/siam-scan-local',
  ])
  assert.equal(
    await posixOut.file('siam-agent/README.md')!.async('string'),
    '# SIAM Agent Linux (release)\n'
  )

  const windowsOut = await JSZip.loadAsync(
    await buildAgentPackage(
      { ...BASE_CONFIG, platform: 'windows' },
      memorySource(await makeWindowsBaseZip())
    )
  )
  assert.deepEqual(fileNames(windowsOut), [
    'siam-agent/.env',
    'siam-agent/README.md',
    'siam-agent/siam-agent.exe',
    'siam-agent/start-agent.cmd',
  ])
  assert.equal(
    await windowsOut.file('siam-agent/README.md')!.async('string'),
    '# SIAM Agent Windows (release)\r\n'
  )
})

test('buildAgentPackage: escribe siam-agent/.env con las 4 variables y LF en posix / CRLF en windows', async () => {
  const sources: Record<AgentPlatform, Uint8Array> = {
    posix: await makePosixBaseZip(),
    windows: await makeWindowsBaseZip(),
  }

  for (const platform of ['posix', 'windows'] as const) {
    const out = await JSZip.loadAsync(
      await buildAgentPackage({ ...BASE_CONFIG, platform }, memorySource(sources[platform]))
    )
    const env = await out.file('siam-agent/.env')!.async('string')

    if (platform === 'posix') {
      assert.equal(env.includes('\r'), false, 'posix .env no debe contener CR')
    } else {
      assert.equal(/\n/.test(env), true, 'windows .env debe tener saltos de línea')
      assert.equal(/(^|[^\r])\n/.test(env), false, 'windows .env no debe tener LF sueltos')
    }

    const lines = env.replace(/\r\n/g, '\n').split('\n').filter(Boolean)
    assert.deepEqual(lines, [
      `AGENT_ID=${BASE_CONFIG.agentId}`,
      `PLATFORM_TOKEN=${BASE_CONFIG.platformToken}`,
      `PLATFORM_URL=${BASE_CONFIG.platformUrl}`,
      `HEARTBEAT_URL=${BASE_CONFIG.heartbeatUrl}`,
    ])
  }
})

test('buildAgentPackage: preserva permisos POSIX del ejecutable, symlink interno y asigna 100600 al .env', async () => {
  const bytes = await buildAgentPackage(
    { ...BASE_CONFIG, platform: 'posix' },
    memorySource(await makePosixBaseZip())
  )
  const out = await JSZip.loadAsync(bytes)

  assert.equal(out.files['siam-agent/siam-agent'].unixPermissions, 0o100755)
  assert.equal(out.files['siam-agent/_internal/libtest.so.1'].unixPermissions, 0o120777)
  assert.equal(await out.file('siam-agent/_internal/libtest.so.1')!.async('string'), 'libtest.so')
  assert.equal(out.files['siam-agent/.env'].unixPermissions, 0o100600)
})

test('buildAgentPackage: limpia cualquier .env residual del ZIP base (case-insensitive) antes de inyectar el nuevo', async () => {
  const baseWithResidualEnv = await makeWindowsBaseZip(zip => {
    zip.file('.env', 'STALE=root\r\n')
    zip.file('siam-agent/.env', 'STALE=lower\r\n')
    zip.file('siam-agent/.ENV', 'STALE=upper\r\n')
    zip.file('siam-agent/nested/.env', 'STALE=nested\r\n')
    zip.file('siam-agent/.env.example', 'EXAMPLE=keep\r\n')
  })

  const out = await JSZip.loadAsync(
    await buildAgentPackage(
      { ...BASE_CONFIG, platform: 'windows' },
      memorySource(baseWithResidualEnv)
    )
  )

  assert.deepEqual(fileNames(out), [
    'siam-agent/.env',
    'siam-agent/.env.example',
    'siam-agent/README.md',
    'siam-agent/siam-agent.exe',
    'siam-agent/start-agent.cmd',
  ])
  const env = await out.file('siam-agent/.env')!.async('string')
  assert.equal(env.includes('STALE='), false)
  assert.equal(env.includes(`PLATFORM_TOKEN=${BASE_CONFIG.platformToken}`), true)
})

test('buildAgentPackage: rechaza ZIP corrupto con AgentArtifactError', async () => {
  const corrupt = new TextEncoder().encode('esto no es un archivo zip')
  await assert.rejects(
    () => buildAgentPackage({ ...BASE_CONFIG, platform: 'posix' }, memorySource(corrupt)),
    AgentArtifactError
  )
})

test('buildAgentPackage: rechaza ZIP sin ejecutable esperado o si el ejecutable es un directorio', async () => {
  const emptyZip = await new JSZip()
    .file('siam-agent/README.md', '# sin ejecutable\n')
    .generateAsync({ type: 'uint8array', compression: 'DEFLATE', platform: 'UNIX' })

  await assert.rejects(
    () => buildAgentPackage({ ...BASE_CONFIG, platform: 'posix' }, memorySource(emptyZip)),
    AgentArtifactError
  )

  const dirZip = new JSZip()
  dirZip.folder('siam-agent/siam-agent')!.file('dummy', 'x')
  const dirExecutableZip = await dirZip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    platform: 'UNIX',
  })

  await assert.rejects(
    () => buildAgentPackage({ ...BASE_CONFIG, platform: 'posix' }, memorySource(dirExecutableZip)),
    AgentArtifactError
  )
})

test('buildAgentPackage: rechaza ZIP de plataforma cruzada con AgentArtifactError', async () => {
  const posixZip = await makePosixBaseZip()
  const windowsZip = await makeWindowsBaseZip()

  await assert.rejects(
    () => buildAgentPackage({ ...BASE_CONFIG, platform: 'posix' }, memorySource(windowsZip)),
    AgentArtifactError
  )
  await assert.rejects(
    () => buildAgentPackage({ ...BASE_CONFIG, platform: 'windows' }, memorySource(posixZip)),
    AgentArtifactError
  )
})

test('buildAgentPackage: rechaza rutas inválidas en el ZIP base (.., /, \\, unidad)', async () => {
  const unsafePaths = [
    '../escape-evil.txt',
    'siam-agent/../evil.txt',
    '/etc/siam-passwd.txt',
    'siam-agent\\bad-path.txt',
    'C:/evil-drive-win.txt',
  ]

  for (const badPath of unsafePaths) {
    const placeholder = 'Z'.repeat(badPath.length)
    const base = await makePosixBaseZip(zip => {
      zip.file(placeholder, 'evil')
    })
    const tampered = patchZipEntryName(base, placeholder, badPath)

    await assert.rejects(
      () => buildAgentPackage({ ...BASE_CONFIG, platform: 'posix' }, memorySource(tampered)),
      AgentArtifactError,
      `Debió rechazar la ruta insegura: ${badPath}`
    )
  }
})

test('isAgentPlatform: acepta los dos valores válidos y rechaza cualquier otra cosa', () => {
  assert.equal(isAgentPlatform('posix'), true)
  assert.equal(isAgentPlatform('windows'), true)
  assert.equal(isAgentPlatform('linux'), false)
  assert.equal(isAgentPlatform(''), false)
  assert.equal(isAgentPlatform(undefined), false)
  assert.equal(isAgentPlatform({ platform: 'windows' }), false)
})
