import type { ReactNode } from 'react'
import { MantineProvider } from '@mantine/core'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { theme } from '@/lib/theme'
import type { ExplanationView } from '@/domain/ai/explanations'
import { ControlExplanation } from './ControlExplanation'

const Wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider theme={theme}>{children}</MantineProvider>
)

const text = {
  resumen: 'Hay información sin copia de respaldo.',
  por_que: 'Se declaró almacenamiento local sin copia.',
  consecuencias: ['Podría perderse información ante una falla.'],
  acciones: ['Definir un respaldo periódico.'],
}

const renderState = (explanation: ExplanationView) =>
  render(<ControlExplanation explanation={explanation} />, { wrapper: Wrapper })

describe('ControlExplanation', () => {
  it('pending: solo el aviso de preparación', () => {
    renderState({ status: 'pending' })
    expect(screen.getByText('Explicación de IA en preparación.')).toBeTruthy()
    expect(screen.queryByText(/Generado por IA/)).toBeNull()
  })

  it('current: texto de IA con etiqueta, consecuencias con viñetas y acciones numeradas', () => {
    const { container } = renderState({
      status: 'current',
      text,
      generated_at: '2026-12-06T10:00:00.000Z',
    })
    expect(screen.getByText(/Generado por IA/)).toBeTruthy()
    expect(screen.getByText(text.resumen)).toBeTruthy()
    expect(screen.getByText('Qué podría pasar')).toBeTruthy()
    expect(container.querySelector('ol')).toBeTruthy()
    expect(container.querySelector('ul')).toBeTruthy()
    expect(screen.queryByText(/se actualizará en breve/)).toBeNull()
  })

  it('stale: la IA con aviso de cambios', () => {
    renderState({ status: 'stale', text, generated_at: '2026-12-01T10:00:00.000Z' })
    expect(screen.getByText(/se actualizará en breve/)).toBeTruthy()
    expect(screen.getByText(text.resumen)).toBeTruthy()
  })

  it('unavailable o sin estado: nada', () => {
    renderState({ status: 'unavailable' })
    expect(screen.queryByText(/IA/)).toBeNull()
  })

  it('el texto de IA se muestra como texto, nunca como HTML', () => {
    renderState({ status: 'current', text: { ...text, resumen: '<img src=x onerror=alert(1)>' } })
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy()
    expect(document.querySelector('img')).toBeNull()
  })
})
