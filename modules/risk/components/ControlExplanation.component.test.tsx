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

const motive = {
  motivo: 'answer|A.8.13.backup|local_only||',
  titulo: '¿Cómo se respaldan los datos?',
  detalle: 'Respondiste: Solo almacenamiento local',
  por_que: 'Se declaró almacenamiento local sin copia.',
  consecuencias: ['Podría perderse información ante una falla.'],
  acciones: ['Definir un respaldo periódico.'],
}
const text = {
  resumen: 'El control busca que la información pueda recuperarse.',
  motivos: [motive],
}

const renderState = (explanation: ExplanationView, maturityUnknown = false) =>
  render(<ControlExplanation explanation={explanation} maturityUnknown={maturityUnknown} />, {
    wrapper: Wrapper,
  })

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
    // The motive heading is SIAM's label, never model text.
    expect(screen.getByText(motive.titulo)).toBeTruthy()
    expect(screen.getByText(motive.detalle)).toBeTruthy()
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

  it('alcance parcial: sin resumen, con la nota de alcance; madurez desconocida avisada', () => {
    renderState({ status: 'current', text: { motivos: [motive] }, partial: true }, true)
    expect(screen.getByText(/solo lo que corresponde a este alcance/)).toBeTruthy()
    expect(screen.getByText(/perfil de madurez/)).toBeTruthy()
    expect(screen.getByText(motive.por_que)).toBeTruthy()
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
