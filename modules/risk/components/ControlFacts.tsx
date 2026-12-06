import { SimpleGrid, Stack, Text } from '@mantine/core'
import type { ReactNode } from 'react'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { CONTROL_WARNING, type ControlIndex } from '@/domain/risk/deficiency-index'
import { HeaderHint, Hint } from './HeaderHint'

const percent = (value: number) => `${Math.round(value * 100)} %`

const WARNING_HINT = `Control importante (importancia ${CONTROL_WARNING.minImportance} o más) con menos del ${CONTROL_WARNING.belowCoverage} % de información: su deficiencia puede cambiar al completarla.`

function Fact({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed" component="div">
        {hint ? <HeaderHint label={label} hint={hint} /> : label}
      </Text>
      {children}
    </Stack>
  )
}

/** The numbers of one control, shown also when the index is hidden (D_c is null then). */
export function ControlFacts({ control, scope }: { control: ControlIndex; scope: string | null }) {
  const { importance, deficiency, coverage, evaluated_pairs, pending_pairs, warning } = control
  return (
    <SimpleGrid cols={{ base: 2, sm: scope ? 4 : 3 }} spacing="md" verticalSpacing="sm">
      <Fact
        label="Importancia"
        hint="Peso fijo del control en el índice: 8, 4, 2 o 1. Cuanto más alto, más pesa su incumplimiento en el resultado general."
      >
        <Text size="sm">{importance} de 8</Text>
      </Fact>
      <Fact
        label="Deficiencia"
        hint="Qué parte de lo evaluado en este control no cumple: 0 % todo cumple, 100 % nada cumple. Los equipos más críticos pesan más. Se oculta mientras haya poca información."
      >
        <Text size="sm">{deficiency === null ? '—' : percent(deficiency)}</Text>
      </Fact>
      <Fact
        label="Información disponible"
        hint="Qué parte de lo que corresponde revisar en este control tiene información vigente. Con poca información, la deficiencia es menos representativa."
      >
        <Text size="sm">
          {percent(coverage)}{' '}
          <Text span size="xs" c="dimmed">
            ({evaluated_pairs} de {evaluated_pairs + pending_pairs})
          </Text>
        </Text>
        {warning && (
          <Hint hint={WARNING_HINT}>
            {/* StatusBadge no reenvía ref: el span le da al Tooltip un ancla. */}
            <span tabIndex={0} style={{ display: 'inline-block' }}>
              <StatusBadge tone="warning" label="Información limitada" />
            </span>
          </Hint>
        )}
      </Fact>
      {scope && (
        <Fact label="Alcance">
          <Text size="sm">{scope}</Text>
        </Fact>
      )}
    </SimpleGrid>
  )
}
