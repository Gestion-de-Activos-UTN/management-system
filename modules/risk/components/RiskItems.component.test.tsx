import type { ReactNode } from 'react'
import { MantineProvider } from '@mantine/core'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { theme } from '@/lib/theme'
import type { PendingItemDTO, ReasonDTO, Subject } from '../service'
import { SurveyPending } from './RiskItems'

const Wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider theme={theme}>{children}</MantineProvider>
)

const reason = (key: string): ReasonDTO => ({
  key,
  list: 'pending',
  class: 'missing_information',
  priority: null,
  reason_code: key.split('|').pop()!,
  adjustments: [],
})

const asset = (key: string, label: string): Subject => ({
  kind: 'asset',
  asset_key: `manual:${key}`,
  asset_label: label,
  criticality: 'unknown',
})

const item = (subject: string, control_key: string, label: string): PendingItemDTO => ({
  key: `asset:${subject}|${control_key}`,
  group: 'survey',
  control_key,
  importance: null,
  subject: asset(subject, label),
  reasons: [reason(`asset:${subject}|${control_key}|missing_${control_key}`)],
})

describe('SurveyPending', () => {
  it('muestra cada equipo una vez, con todo lo que le falta, sin repetir la criticidad', () => {
    render(
      <SurveyPending
        items={[
          item('p1', 'A.5.12', 'Impresora recepción'),
          item('e1', 'A.5.9', 'equipo-1-1'),
          item('p1', 'A.5.9', 'Impresora recepción'),
        ]}
      />,
      { wrapper: Wrapper }
    )
    expect(screen.getAllByText('Impresora recepción')).toHaveLength(1)
    expect(screen.getAllByText('equipo-1-1')).toHaveLength(1)
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByText(/Criticidad/)).toBeNull()
  })
})
