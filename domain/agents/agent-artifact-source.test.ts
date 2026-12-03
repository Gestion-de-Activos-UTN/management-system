import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { AgentArtifactError, filesystemAgentArtifactSource } from './agent-artifact-source'

async function withTempArtifactRoot(run: (root: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'siam-artifact-source-test-'))
  const previous = process.env.SCANNER_SOURCE_ROOT
  process.env.SCANNER_SOURCE_ROOT = root
  try {
    await run(root)
  } finally {
    if (previous == null) delete process.env.SCANNER_SOURCE_ROOT
    else process.env.SCANNER_SOURCE_ROOT = previous
    await fs.rm(root, { recursive: true, force: true })
  }
}

test('filesystemAgentArtifactSource: resuelve coincidencia única agnóstica de versión por plataforma y solo en primer nivel', async () => {
  await withTempArtifactRoot(async root => {
    const linuxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01])
    const windowsBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x02])

    await fs.writeFile(path.join(root, 'siam-agent-1.4.2-linux-x64.zip'), linuxBytes)
    await fs.writeFile(path.join(root, 'siam-agent-2.0.0-rc1-windows-x64.zip'), windowsBytes)
    await fs.writeFile(path.join(root, 'siam-agent-1.4.2-linux-arm64.zip'), 'ignored')
    await fs.writeFile(path.join(root, 'SHA256SUMS'), 'ignored')
    // Un archivo con el mismo patrón en un subdirectorio no debe contar como duplicado.
    await fs.mkdir(path.join(root, 'nested'))
    await fs.writeFile(path.join(root, 'nested', 'siam-agent-9.9.9-linux-x64.zip'), 'nested')

    const posixResult = await filesystemAgentArtifactSource.getBaseZip('posix')
    assert.ok(posixResult instanceof Uint8Array)
    assert.deepEqual(posixResult, linuxBytes)

    const windowsResult = await filesystemAgentArtifactSource.getBaseZip('windows')
    assert.ok(windowsResult instanceof Uint8Array)
    assert.deepEqual(windowsResult, windowsBytes)
  })
})

test('filesystemAgentArtifactSource: falla con AgentArtifactError cuando hay 0 coincidencias', async () => {
  await withTempArtifactRoot(async root => {
    await fs.writeFile(path.join(root, 'siam-agent-1.0.0-windows-x64.zip'), 'win-only')

    await assert.rejects(
      () => filesystemAgentArtifactSource.getBaseZip('posix'),
      AgentArtifactError
    )
  })
})

test('filesystemAgentArtifactSource: falla con AgentArtifactError cuando hay versiones duplicadas (>1 coincidencia)', async () => {
  await withTempArtifactRoot(async root => {
    await fs.writeFile(path.join(root, 'siam-agent-1.0.0-linux-x64.zip'), 'v1')
    await fs.writeFile(path.join(root, 'siam-agent-1.1.0-linux-x64.zip'), 'v2')

    await assert.rejects(
      () => filesystemAgentArtifactSource.getBaseZip('posix'),
      AgentArtifactError
    )
  })
})

test('filesystemAgentArtifactSource: rechaza entradas que no son archivo regular (directorio)', async () => {
  await withTempArtifactRoot(async root => {
    await fs.mkdir(path.join(root, 'siam-agent-1.0.0-linux-x64.zip'))

    await assert.rejects(
      () => filesystemAgentArtifactSource.getBaseZip('posix'),
      AgentArtifactError
    )
  })
})

test('filesystemAgentArtifactSource: rechaza symlinks externos con AgentArtifactError', async t => {
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'siam-artifact-outside-'))
  const outsideFile = path.join(outsideDir, 'real-release.zip')
  await fs.writeFile(outsideFile, 'outside-bytes')

  try {
    await withTempArtifactRoot(async root => {
      const linkPath = path.join(root, 'siam-agent-1.0.0-linux-x64.zip')
      try {
        await fs.symlink(outsideFile, linkPath)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EPERM') {
          t.skip('El entorno Windows actual no tiene privilegios para crear symlinks')
          return
        }
        throw err
      }

      await assert.rejects(
        () => filesystemAgentArtifactSource.getBaseZip('posix'),
        AgentArtifactError
      )
    })
  } finally {
    await fs.rm(outsideDir, { recursive: true, force: true })
  }
})

test('filesystemAgentArtifactSource: falla con AgentArtifactError si el directorio no existe', async () => {
  const missingRoot = path.join(
    os.tmpdir(),
    `siam-missing-artifacts-${Date.now()}-${Math.random()}`
  )
  const previous = process.env.SCANNER_SOURCE_ROOT
  process.env.SCANNER_SOURCE_ROOT = missingRoot
  try {
    await assert.rejects(
      () => filesystemAgentArtifactSource.getBaseZip('posix'),
      AgentArtifactError
    )
  } finally {
    if (previous == null) delete process.env.SCANNER_SOURCE_ROOT
    else process.env.SCANNER_SOURCE_ROOT = previous
  }
})
