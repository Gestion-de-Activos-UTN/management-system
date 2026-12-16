import assert from 'node:assert/strict'
import test from 'node:test'
import type { Asset } from '@/app/types/payload-types'
import { tallyAssetAccuracy } from './asset-accuracy'

const asset = (id: string, fields: Partial<Asset>) =>
  ({ id, services: [], ...fields }) as unknown as Asset

test('tallyAssetAccuracy: aciertos y errores por nivel de la heurística y de la IA', () => {
  const router = asset('a1', {
    ip: '192.168.1.1',
    gateway_ip: '192.168.1.1',
    confirmed_type: 'gateway',
  } as Partial<Asset>)
  const printerAsRouter = asset('a2', {
    ip: '192.168.1.1',
    gateway_ip: '192.168.1.1',
    confirmed_type: 'printer',
  } as Partial<Asset>)
  const blank = asset('a3', { confirmed_type: 'server' } as Partial<Asset>)
  const tally = tallyAssetAccuracy(
    [router, printerAsRouter, blank],
    new Map([
      ['a2', 'printer'],
      ['a3', 'workstation'],
    ])
  )
  assert.deepEqual(tally, {
    confirmed: 3,
    likely: [1, 1],
    possible: [0, 0],
    unknown: 1,
    ai: [1, 1],
  })
})
