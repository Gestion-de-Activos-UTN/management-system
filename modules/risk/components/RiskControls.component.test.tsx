import type { ReactNode } from 'react'
import { MantineProvider } from '@mantine/core'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { theme } from '@/lib/theme'
import type { ControlIndex } from '@/domain/risk/deficiency-index'
import type { DeficiencyItemDTO, PendingItemDTO, ReasonDTO, Subject } from '../service'
import { RiskControls } from './RiskControls'

const Wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider theme={theme}>{children}</MantineProvider>
)

const control = (control_key: string, importance: number): ControlIndex => ({
  control_key,
  importance,
  deficiency: 0.5,
  coverage: 1,
  evaluated_pairs: 2,
  pending_pairs: 0,
  warning: false,
})

const reason = (overrides: Partial<ReasonDTO>): ReasonDTO => ({
  key: 'r',
  list: 'deficiency',
  class: 'deficiency',
  priority: 'high',
  reason_code: 'answer_no',
  adjustments: [],
  ...overrides,
})

const asset = (key: string): Subject => ({
  kind: 'asset',
  asset_key: `manual:${key}`,
  asset_label: `Equipo ${key}`,
  criticality: 'high',
})

const organization: Subject = {
  kind: 'organization',
  id: 'org',
  label: 'Acme',
  affected_assets: 21,
  // Ten assets reached: more than the eight chips shown before «Ver los N».
  assets: Array.from({ length: 10 }, (_, index) => ({
    asset_key: `manual:o${index}`,
    asset_label: `Alcanzado ${index}`,
    criticality: index === 0 ? ('critical' as const) : ('low' as const),
  })),
}

const deficiency = (
  control_key: string,
  key: string,
  subject: Subject,
  priority: DeficiencyItemDTO['priority'] = 'high'
): DeficiencyItemDTO => ({
  key,
  control_key,
  priority,
  subject,
  compliance: 0,
  status: 'non_compliant',
  reasons: [
    reason({
      key: `${key}|q`,
      priority,
      question_key: 'A.5.15.access_revocation',
      option_key: 'no',
    }),
  ],
})

const pending: PendingItemDTO = {
  key: 'p',
  group: 'control',
  control_key: 'A.8.13',
  importance: 2,
  subject: asset('p'),
  reasons: [
    reason({
      key: 'p|r',
      list: 'pending',
      class: 'missing_information',
      priority: null,
      reason_code: 'criticality_assignment',
    }),
  ],
}

const controls = [control('A.8.2', 8), control('A.5.15', 4), control('A.8.13', 2)]

const renderControls = (deficiencies: DeficiencyItemDTO[]) =>
  render(
    <RiskControls
      controls={controls}
      deficiencies={deficiencies}
      pending={[pending]}
      asOrganization="org-9"
    />,
    { wrapper: Wrapper }
  )

const detail = () => document.getElementById('risk-control-detail')!
const controlButtons = () => screen.getAllByRole('button', { name: /A\.\d/ })

describe('RiskControls', () => {
  it('orders by highest priority and opens a control in the drawer', async () => {
    renderControls([
      deficiency('A.8.2', 'a', asset('a'), 'medium'),
      deficiency('A.5.15', 'b', organization, 'critical'),
    ])
    const [first, second] = controlButtons()
    expect(first.textContent).toContain('A.5.15')
    expect(second.textContent).toContain('A.8.2')
    // An organization declaration never reads «0 equipos».
    expect(screen.getByText('Organización (alcanza 21 equipos)')).toBeTruthy()
    expect(document.getElementById('risk-control-detail')).toBeNull()

    await userEvent.click(second)
    expect(within(detail()).getByText('Equipo a')).toBeTruthy()
    expect(within(detail()).getByText('2 de 2')).toBeTruthy()
    await userEvent.click(within(detail()).getByRole('button', { name: /Anterior/ }))
    expect(within(detail()).getByText('1 de 2')).toBeTruthy()
    expect(within(detail()).getByText('Organización: Acme')).toBeTruthy()
  })

  it('names every asset a shared declaration reaches, and the criticality of an asset', async () => {
    renderControls([
      deficiency('A.5.15', 'b', organization),
      // Lower priority: A.5.15 comes first despite its lower importance.
      deficiency('A.8.2', 'a', asset('a'), 'medium'),
    ])
    await userEvent.click(controlButtons()[0])
    expect(within(detail()).getByText('Alcanza 10 equipos:')).toBeTruthy()
    const chip = within(detail()).getByRole('link', { name: 'Alcanzado 0 · crítica' })
    expect(chip.getAttribute('href')).toContain('asOrganization=org-9')
    expect(within(detail()).getAllByText(/^Alcanzado \d · /)).toHaveLength(8)
    await userEvent.click(within(detail()).getByRole('button', { name: 'Ver los 10' }))
    expect(within(detail()).getAllByText(/^Alcanzado \d · /)).toHaveLength(10)

    await userEvent.click(within(detail()).getByRole('button', { name: /Siguiente/ }))
    expect(within(detail()).getByText(/Criticidad alta/)).toBeTruthy()
  })

  it('shows the question before the answer, with the action to change it', async () => {
    renderControls([deficiency('A.5.15', 'b', organization)])
    await userEvent.click(controlButtons()[0])
    const content = detail().textContent ?? ''
    expect(content.indexOf('Respondiste:')).toBeGreaterThan(content.indexOf('¿'))
    expect(screen.getByRole('link', { name: 'Cambiar respuesta' }).getAttribute('href')).toBe(
      '/portal/security-review?asOrganization=org-9'
    )
  })

  it('filters the table', async () => {
    renderControls([deficiency('A.8.2', 'a', asset('a'))])
    expect(controlButtons()).toHaveLength(1)
    await userEvent.click(screen.getByText('Falta información'))
    expect(controlButtons()).toHaveLength(1)
    expect(controlButtons()[0].textContent).toContain('A.8.13')
    await userEvent.click(screen.getByText('Todos'))
    expect(controlButtons()).toHaveLength(3)
  })

  it('shows five subjects and the rest in place', async () => {
    renderControls(
      Array.from({ length: 7 }, (_, index) => deficiency('A.8.2', `a${index}`, asset(`a${index}`)))
    )
    await userEvent.click(controlButtons()[0])
    expect(within(detail()).getAllByText(/^Equipo a\d$/)).toHaveLength(5)
    await userEvent.click(screen.getByRole('button', { name: 'Ver 2 más' }))
    expect(within(detail()).getAllByText(/^Equipo a\d$/)).toHaveLength(7)
  })

  it('never claims everything is protected when there are no deficiencies', () => {
    renderControls([])
    expect(screen.getByText(/Esto no significa que todo esté protegido/)).toBeTruthy()
  })
})
