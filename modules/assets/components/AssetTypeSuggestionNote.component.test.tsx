import type { ReactNode } from 'react'
import { MantineProvider } from '@mantine/core'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { theme } from '@/lib/theme'
import type { AssetSuggestionView } from '@/domain/ai/asset-suggestions'
import { ruleSignalParts } from '../asset-type-suggestion-labels'
import { AssetTypeSuggestionNote } from './AssetTypeSuggestionNote'

const Wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider theme={theme}>{children}</MantineProvider>
)

const heuristic = { type: 'mobile' as const, tier: 'possible' as const, signals: [] }
const ai = {
  type: 'other' as const,
  confidence: 'low' as const,
  signals: [],
  generated_at: '2026-12-14T09:22:03.000Z',
}
const view = (overrides: Partial<AssetSuggestionView>): AssetSuggestionView => ({
  origin: 'heuristic',
  heuristic,
  ai: null,
  ...overrides,
})

describe('AssetTypeSuggestionNote', () => {
  it('solo reglas: una fila con tipo y certeza, sin aviso', () => {
    render(<AssetTypeSuggestionNote rules={heuristic} suggestion={view({})} />, {
      wrapper: Wrapper,
    })
    expect(screen.getByText('Teléfono o tablet')).toBeTruthy()
    expect(screen.getByText('Posible')).toBeTruthy()
    expect(screen.queryByText(/IA/)).toBeNull()
    expect(screen.queryByText('Las fuentes sugieren tipos distintos')).toBeNull()
  })

  it('no coinciden: dos filas y el aviso', () => {
    render(
      <AssetTypeSuggestionNote rules={heuristic} suggestion={view({ origin: 'disagree', ai })} />,
      { wrapper: Wrapper }
    )
    expect(screen.getByText('Otro dispositivo de red')).toBeTruthy()
    expect(screen.getByText('Baja')).toBeTruthy()
    expect(screen.getByText('Las fuentes sugieren tipos distintos')).toBeTruthy()
  })

  it('IA pendiente y reglas sin datos', () => {
    render(
      <AssetTypeSuggestionNote
        rules={{ type: null, tier: 'unknown' }}
        suggestion={view({ origin: 'awaiting_ai' })}
      />,
      { wrapper: Wrapper }
    )
    expect(screen.getByText('Sin datos suficientes')).toBeTruthy()
    expect(screen.getByText('Pendiente')).toBeTruthy()
  })
})

describe('ruleSignalParts', () => {
  it('separa la etiqueta del valor y escribe bien los protocolos', () => {
    expect(ruleSignalParts('nombre ssdp "uuid:abc"')).toEqual({
      label: 'Nombre SSDP',
      value: 'uuid:abc',
    })
    expect(ruleSignalParts('puerto 53 abierto')).toEqual({
      label: 'Puerto 53 abierto',
      value: null,
    })
  })
})
