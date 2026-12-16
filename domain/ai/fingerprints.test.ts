import assert from 'node:assert/strict'
import test from 'node:test'
import type { Reason } from '@/domain/risk/priority'
import { explanationMaterial } from './explain-control'
import {
  assetEvidence,
  controlContext,
  controlFingerprint,
  listedDeficiencyControls,
  sanitizeHostname,
  technicalFingerprint,
  type AssetEvidenceInput,
  type ContributionRow,
} from './fingerprints'

const versions = { prompt: 'p1', grounding: 'g1', model: 'a/b' }

function reason(subject: string, overrides: Partial<Reason> = {}): Reason {
  return {
    key: `${subject}|A.8.13|A.8.13.backup:local_only`,
    list: 'deficiency',
    class: 'deficiency',
    priority: 'high',
    reason_code: 'answer',
    source: { kind: 'answer', question_key: 'A.8.13.backup', option_key: 'local_only' },
    adjustments: [],
    ...overrides,
  }
}

function row(
  asset: string,
  overrides: Partial<ContributionRow> = {},
  reasons?: Reason[]
): ContributionRow {
  return {
    control_key: 'A.8.13',
    reasons: reasons ?? [reason(`asset:${asset}`)],
    ...overrides,
  }
}

const fingerprint = (rows: ContributionRow[], maturity: 'initial' | null = null, v = versions) =>
  controlFingerprint(explanationMaterial(controlContext(rows, 'A.8.13'), maturity), v)

test('huella material: cantidad de activos y orden no la cambian', () => {
  const base = fingerprint([row('1')])
  assert.equal(fingerprint([row('1'), row('2'), row('3')]), base)
  assert.equal(fingerprint([row('3'), row('1')]), base)
})

test('huella material: motivo nuevo, clase y dejar de ser obligatorio la cambian', () => {
  const base = fingerprint([row('1')])
  const changes = [
    [
      row('1'),
      row('2', {}, [
        reason('asset:2', {
          source: { kind: 'answer', question_key: 'A.8.13.backup', option_key: 'personal_cloud' },
        }),
      ]),
    ],
    [row('1', {}, [reason('asset:1', { priority: 'low' })])],
    [row('1', {}, [reason('asset:1', { class: 'improvement' })])],
  ]
  for (const rows of changes) assert.notEqual(fingerprint(rows), base)
})

test('huella material: lo que depende de los equipos de una oficina no la cambia', () => {
  const elevated = reason('asset:2', {
    priority: 'critical',
    adjustments: ['critical_combination'],
  })
  assert.equal(fingerprint([row('1'), row('2', {}, [elevated])]), fingerprint([row('1')]))
})

test('huella material: madurez y versiones la cambian', () => {
  const base = fingerprint([row('1')])
  assert.notEqual(fingerprint([row('1')], 'initial'), base)
  assert.notEqual(fingerprint([row('1')], null, { ...versions, grounding: 'g2' }), base)
  assert.notEqual(fingerprint([row('1')], null, { ...versions, prompt: 'p2' }), base)
  assert.notEqual(fingerprint([row('1')], null, { ...versions, model: 'a/c' }), base)
})

test('huella material: solo motivos de la lista deficiencias; pendientes no cuentan', () => {
  const pending = reason('asset:9', {
    list: 'pending',
    class: 'missing_information',
    priority: null,
  })
  const base = fingerprint([row('1')])
  assert.equal(fingerprint([row('1'), row('9', {}, [pending])]), base)
  assert.deepEqual(listedDeficiencyControls([row('9', {}, [pending])]), [])
  assert.deepEqual(listedDeficiencyControls([row('1')]), ['A.8.13'])
})

test('controles explicables: los mismos que lista Deficiencias, en su orden', () => {
  const low = reason('asset:1', { priority: 'low', class: 'improvement' })
  const subordinate = reason('asset:1', { subordinate_to: 'asset:1|A.8.13|A.8.13.backup' })
  // Solo bajos o solo subordinados: la UI no los lista, así que no se explican.
  assert.deepEqual(listedDeficiencyControls([row('1', {}, [low])]), [])
  assert.deepEqual(listedDeficiencyControls([row('1', {}, [subordinate])]), [])
  // Un motivo bajo junto a uno medio en otra fila del mismo control sí lo lista.
  assert.deepEqual(
    listedDeficiencyControls([
      row('1', {}, [low]),
      row('2', {}, [reason('asset:2', { priority: 'medium' })]),
    ]),
    ['A.8.13']
  )
  // Prioridad primero, después importancia (A.8.2=8 > A.8.13=4 > A.5.25=1), después la clave.
  const at = (control_key: string, priority: Reason['priority']) =>
    row(control_key, { control_key }, [reason(`asset:${control_key}`, { priority })])
  assert.deepEqual(
    listedDeficiencyControls([
      at('A.5.25', 'medium'),
      at('A.8.13', 'medium'),
      at('A.8.2', 'medium'),
      at('A.8.22', 'medium'),
      at('A.5.15', 'critical'),
    ]),
    ['A.5.15', 'A.8.2', 'A.8.13', 'A.8.22', 'A.5.25']
  )
})

const asset: AssetEvidenceInput = {
  ip: '10.0.0.5',
  hostname: 'NAS-Backup.corp.example.com',
  vendor: 'Synology',
  os: { name: 'Linux 4.4', accuracy: 95, device_type: 'storage-misc' },
  services: [
    { port: 22, protocol: 'tcp', state: 'open', product: 'OpenSSH' },
    { port: 5000, protocol: 'tcp', state: 'open', product: 'nginx' },
    { port: 23, protocol: 'tcp', state: 'closed' },
  ],
}

const technical = (value: AssetEvidenceInput) =>
  technicalFingerprint(assetEvidence(value), versions)

test('huella técnica: reescaneo idéntico, otro orden y puertos no abiertos no la cambian', () => {
  const base = technical(asset)
  assert.equal(technical({ ...asset, services: [...asset.services!].reverse() }), base)
  assert.equal(
    technical({
      ...asset,
      services: [...asset.services!.slice(0, 2), { port: 80, state: 'filtered' }],
    }),
    base
  )
  // Different domain, same first label: the domain never leaves SIAM.
  assert.equal(technical({ ...asset, hostname: 'nas-backup.other.net' }), base)
})

test('huella técnica: puerto abierto nuevo, hostname, fabricante y gateway la cambian', () => {
  const base = technical(asset)
  assert.notEqual(
    technical({ ...asset, services: [...asset.services!, { port: 445, state: 'open' }] }),
    base
  )
  assert.notEqual(technical({ ...asset, hostname: 'printer-2' }), base)
  assert.notEqual(technical({ ...asset, vendor: 'QNAP' }), base)
  assert.notEqual(technical({ ...asset, gateway_ip: '10.0.0.5' }), base)
})

test('sanitización: hostname a primera etiqueta, sin IP, banners truncados y sin control', () => {
  assert.equal(sanitizeHostname('Laptop-Juan.corp.example.com'), 'laptop-juan')
  assert.equal(sanitizeHostname('192.168.0.1'), null)
  assert.equal(sanitizeHostname('fe80::1'), null)
  assert.equal(sanitizeHostname('a'.repeat(80)), 'a'.repeat(32))
  const evidence = assetEvidence({
    services: [{ port: 80, state: 'open', product: `evil\u0000\nbanner ${'x'.repeat(100)}` }],
  })
  const banner = String(evidence.find(item => item.id === 'port:tcp:80')?.value)
  assert.equal(banner.length, 48)
  assert.doesNotMatch(banner, /[\u0000-\u001f]/)
})
