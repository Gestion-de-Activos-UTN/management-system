import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'

async function createPosixBaseZip(): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('siam-agent/siam-agent', '#!/bin/sh\necho ok\n', { unixPermissions: '100755' })
  zip.file('siam-agent/siam-scan-local', '#!/bin/sh\necho scan\n', { unixPermissions: '100755' })
  zip.file('siam-agent/_internal/libtest.so', 'libtest-binary', { unixPermissions: '100644' })
  zip.file('siam-agent/_internal/libtest.so.1', 'libtest.so', { unixPermissions: '120777' })
  zip.file('siam-agent/README.md', '# SIAM Agent (Linux x64)\n', { unixPermissions: '100644' })
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', platform: 'UNIX' })
}

async function createWindowsBaseZip(): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('siam-agent/siam-agent.exe', 'MZ-fixture')
  zip.file('siam-agent/start-agent.cmd', '@echo off\r\n"%~dp0siam-agent.exe" %*\r\n')
  zip.file('siam-agent/README.md', '# SIAM Agent (Windows x64)\r\n')
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', platform: 'DOS' })
}

// Helper solo para tests. filesystemAgentArtifactSource lee los ZIPs base desde SCANNER_SOURCE_ROOT
// (agent-artifact-source.ts): se genera un fixture mínimo en tmp para no depender de releases
// reales descargadas en disco durante CI.
export async function withScannerFixture<T>(run: () => Promise<T>): Promise<T> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'siam-scanner-fixture-'))
  const [posixBytes, windowsBytes] = await Promise.all([
    createPosixBaseZip(),
    createWindowsBaseZip(),
  ])
  await Promise.all([
    fs.writeFile(path.join(root, 'siam-agent-0.0.0-test-linux-x64.zip'), posixBytes),
    fs.writeFile(path.join(root, 'siam-agent-0.0.0-test-windows-x64.zip'), windowsBytes),
  ])

  const previous = process.env.SCANNER_SOURCE_ROOT
  process.env.SCANNER_SOURCE_ROOT = root
  try {
    return await run()
  } finally {
    if (previous == null) delete process.env.SCANNER_SOURCE_ROOT
    else process.env.SCANNER_SOURCE_ROOT = previous
    await fs.rm(root, { recursive: true, force: true })
  }
}
