import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inferDeviceCategory } from './inferDeviceCategory'

test('inferDeviceCategory: una coincidencia directa con el gateway identifica el router', () => {
  const result = inferDeviceCategory({
    ip: '192.168.1.1',
    gateway_ip: '192.168.1.1',
    services: [],
  })
  assert.equal(result.category, 'gateway')
  assert.equal(result.tier, 'likely')
})

test('inferDeviceCategory: usa osclass.type de Nmap con mayor peso cuando su precisión es alta', () => {
  const result = inferDeviceCategory({
    os: { name: 'Unknown embedded system', accuracy: 96, device_type: 'printer' },
    services: [],
  })
  assert.equal(result.category, 'printer')
  assert.equal(result.tier, 'likely')
  assert.match(result.signals[0], /clase de dispositivo de Nmap/)
})

test('inferDeviceCategory: OS "Windows" con cero puertos confirmados (nmap fingerprint erróneo de un celular real, os_accuracy=100) clasifica mobile sin depender del modelo en el hostname', () => {
  const result = inferDeviceCategory({
    hostname: 'S25-Ultra-de-Andrea.fibertel.com.ar',
    os: { name: 'Microsoft Windows 10 - 11' },
    services: [],
    asset_coverage: { port_scan: 'complete' },
  })
  assert.equal(result.category, 'mobile')
})

test('inferDeviceCategory: no hardcodea modelos de teléfono — un hostname con un modelo no listado (ej. "S26") sigue sin señal de marca, pero cero puertos + OS contradictorio igual lo inclina a mobile', () => {
  const result = inferDeviceCategory({
    hostname: 'S26-Ultra-de-Bruno.fibertel.com.ar',
    os: { name: 'Microsoft Windows 10 - 11' },
    services: [],
    asset_coverage: { port_scan: 'complete' },
  })
  assert.equal(result.category, 'mobile')
})

test('inferDeviceCategory: OS "Windows" con servicios confirmados (SMB) SÍ es una PC real, no se penaliza', () => {
  const result = inferDeviceCategory({
    os: { name: 'Microsoft Windows 10 - 11' },
    services: [{ port: 445, state: 'open' }],
  })
  assert.equal(result.category, 'workstation')
  assert.equal(result.tier, 'likely')
})

test('inferDeviceCategory: marca de router en el hostname clasifica gateway aunque vendor esté vacío (bug reportado: Tenda)', () => {
  const result = inferDeviceCategory({
    hostname: 'Tenda.fibertel.com.ar',
    vendor: null,
    os: { name: 'VxWorks' },
  })
  assert.equal(result.category, 'gateway')
})

test('inferDeviceCategory: hostname "Docsis-Gateway" clasifica gateway', () => {
  const result = inferDeviceCategory({ hostname: 'Docsis-Gateway.fibertel.com.ar' })
  assert.equal(result.category, 'gateway')
})

test('inferDeviceCategory: hostname genérico ISP-branded ("FlowBox") clasifica gateway', () => {
  const result = inferDeviceCategory({ hostname: 'FlowBox-Z4.fibertel.com.ar' })
  assert.equal(result.category, 'gateway')
})

test('inferDeviceCategory: hostname DESKTOP-* con OS Windows clasifica workstation', () => {
  const result = inferDeviceCategory({
    hostname: 'DESKTOP-CEGN2N3.fibertel.com.ar',
    os: { name: 'Microsoft Windows 10 - 11' },
  })
  assert.equal(result.category, 'workstation')
})

test('inferDeviceCategory: puerto DHCP server (67/68) clasifica gateway aunque no haya otra señal', () => {
  const result = inferDeviceCategory({
    services: [
      { port: 67, state: 'open' },
      { port: 68, state: 'open' },
    ],
  })
  assert.equal(result.category, 'gateway')
})

test('inferDeviceCategory: nginx solo (sin DHCP) no alcanza para "likely server" — señal débil por diseño', () => {
  const result = inferDeviceCategory({
    services: [{ port: 80, product: 'nginx 1.12.2', state: 'open' }],
  })
  assert.equal(result.tier, 'possible')
  assert.equal(result.category, 'server')
})

test('inferDeviceCategory: sin hostname/vendor/os/services es unknown, no adivina', () => {
  const result = inferDeviceCategory({})
  assert.equal(result.category, null)
  assert.equal(result.tier, 'unknown')
})

test('inferDeviceCategory: hostname corto/ambiguo ("gm") sin otra señal es unknown', () => {
  const result = inferDeviceCategory({ hostname: 'gm.fibertel.com.ar' })
  assert.equal(result.tier, 'unknown')
})

test('inferDeviceCategory: puerto de impresora clasifica printer con tier likely', () => {
  const result = inferDeviceCategory({ services: [{ port: 9100, state: 'open' }] })
  assert.equal(result.category, 'printer')
  assert.equal(result.tier, 'likely')
})

test('inferDeviceCategory: no trata puertos filtered o closed como abiertos', () => {
  const result = inferDeviceCategory({
    services: [
      { port: 9100, state: 'filtered' },
      { port: 445, state: 'closed' },
    ],
    asset_coverage: { port_scan: 'partial' },
  })
  assert.equal(result.category, null)
  assert.equal(result.tier, 'unknown')
})

test('inferDeviceCategory: ausencia de puertos solo pesa con cobertura completa', () => {
  const partial = inferDeviceCategory({
    services: [],
    asset_coverage: { port_scan: 'partial' },
  })
  const complete = inferDeviceCategory({
    services: [],
    asset_coverage: { port_scan: 'complete' },
  })
  assert.equal(partial.category, null)
  assert.equal(complete.category, 'mobile')
})

test('inferDeviceCategory: conflicto directo de gateway no clasifica por heurísticas', () => {
  const result = inferDeviceCategory({
    ip: '192.168.1.1',
    gateway_ip: '192.168.1.1',
    gateway_match_conflict: true,
    hostname: 'router',
  })
  assert.equal(result.category, null)
  assert.equal(result.tier, 'unknown')
  assert.match(result.signals[0], /contradictoria/)
})

test('inferDeviceCategory: marca señales contradictorias cuando dos categorías pesan', () => {
  const conflicting = inferDeviceCategory({
    vendor: 'HP',
    services: [{ port: 445, state: 'open' }],
  })
  assert.equal(conflicting.conflicting, true)
  assert.equal(
    inferDeviceCategory({ services: [{ port: 9100, state: 'open' }] }).conflicting,
    false
  )
  assert.equal(inferDeviceCategory({}).conflicting, false)
})

test('inferDeviceCategory: SMB en Linux es Samba (servidor o NAS), no una PC', () => {
  const result = inferDeviceCategory({
    vendor: 'Synology',
    os: { name: 'Linux 5.15', accuracy: 92, device_type: 'general purpose' },
    services: [
      { port: 445, state: 'open' },
      { port: 5000, state: 'open' },
    ],
  })
  assert.equal(result.category, 'server')
})

test('inferDeviceCategory: RDP en Linux es un escritorio, no un servidor', () => {
  const services = [{ port: 3389, state: 'open' }]
  assert.equal(
    inferDeviceCategory({ os: { name: 'Linux 5.15' }, services }).category,
    'workstation'
  )
  // A server distribution with a desktop contradicts itself: left to the AI and the person.
  assert.equal(inferDeviceCategory({ os: { name: 'Ubuntu 22.04' }, services }).conflicting, true)
})

test('inferDeviceCategory: un AP con marca de router no se toma por el gateway', () => {
  const result = inferDeviceCategory({
    hostname: 'ap-warehouse-01',
    vendor: 'Cisco',
    services: [{ port: 443, state: 'open' }],
  })
  assert.notEqual(result.tier === 'likely' && result.category, 'gateway')
})

test('inferDeviceCategory: solo SSH no alcanza para «probable» servidor', () => {
  const result = inferDeviceCategory({
    services: [{ port: 22, state: 'open', product: 'OpenSSH' }],
  })
  assert.equal(result.category, 'server')
  assert.equal(result.tier, 'possible')
})
