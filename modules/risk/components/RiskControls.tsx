'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import {
  Box,
  Button,
  Card,
  Drawer,
  Group,
  SegmentedControl,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core'
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react'
import { DataTable } from '@/components/ui/DataTable'
import type { ExplanationView } from '@/domain/ai/explanations'
import { CONTROL_WARNING } from '@/domain/risk/deficiency-index'
import {
  filterGroups,
  groupByControl,
  scopeSummary,
  type ControlFilter,
  type ControlGroup,
} from '../risk-controls'
import { controlTitle } from '../risk-labels'
import type { DeficiencyItemDTO, PendingItemDTO, RiskEvaluationDTO } from '../service'
import type { AiFeedbackInput } from '../schema'
import { ControlExplanation } from './ControlExplanation'
import { ExplanationVote } from './ExplanationVote'
import { ControlFacts } from './ControlFacts'
import { HeaderHint, Hint } from './HeaderHint'
import { PriorityBadge } from './PriorityBadge'
import { RiskItemLines } from './RiskItems'

const FILTERS: Array<{ value: ControlFilter; label: string }> = [
  { value: 'deficiencies', label: 'Con deficiencias' },
  { value: 'pending', label: 'Falta información' },
  { value: 'all', label: 'Todos' },
]

const EMPTY: Record<ControlFilter, string> = {
  // Plan §6: an empty list never claims that everything is protected.
  deficiencies:
    'No hay deficiencias de prioridad media o mayor en lo evaluado. Esto no significa que todo esté protegido: revisa la información que falta.',
  pending: 'No hay información pendiente para lo evaluado.',
  all: 'No hay controles evaluados.',
}

const WARNING_HINT = `Información limitada: control importante (importancia ${CONTROL_WARNING.minImportance} o más) con menos del ${CONTROL_WARNING.belowCoverage} % de información. Su deficiencia puede cambiar al completarla.`

const percent = (value: number) => `${Math.round(value * 100)} %`

type Row = ControlGroup & { scope: string }

/** Whose items the scope counts: what the filter is about. */
const scopeOf = (group: ControlGroup, filter: ControlFilter) =>
  scopeSummary(
    (filter === 'pending' ? group.pending : group.deficiencies).map(item => item.subject)
  )

const center = { align: 'center' as const }

/** Every cell is one or two short lines, so rows keep the same height and stay aligned. */
function controlColumns(open: (row: Row) => void): ColumnDef<Row, unknown>[] {
  return [
    {
      id: 'control',
      header: 'Control',
      enableSorting: false,
      // The real button for keyboards; the row click is only a mouse shortcut.
      cell: ({ row }) => {
        const key = row.original.control.control_key
        return (
          <UnstyledButton
            onClick={event => {
              event.stopPropagation()
              open(row.original)
            }}
            aria-haspopup="dialog"
          >
            <Text size="sm" fw={600} lh={1.3}>
              {controlTitle(key)}
            </Text>
            <Text size="xs" c="dimmed">
              {key}
            </Text>
          </UnstyledButton>
        )
      },
    },
    {
      id: 'priority',
      header: 'Prioridad',
      size: 100,
      meta: center,
      enableSorting: false,
      cell: ({ row }) =>
        row.original.priority ? (
          <PriorityBadge priority={row.original.priority} size="sm" w={72} />
        ) : (
          <Text size="sm" c="dimmed">
            —
          </Text>
        ),
    },
    {
      id: 'importance',
      header: () => (
        <HeaderHint
          label="Importancia"
          hint="Peso fijo del control en el índice: 8, 4, 2 o 1. Cuanto más alto, más pesa su incumplimiento en el resultado general."
        />
      ),
      size: 120,
      meta: center,
      enableSorting: false,
      cell: ({ row }) => <Text size="sm">{row.original.control.importance} de 8</Text>,
    },
    {
      id: 'deficiency',
      header: () => (
        <HeaderHint
          label="Deficiencia"
          hint="Qué parte de lo evaluado en este control no cumple: 0 % todo cumple, 100 % nada cumple. Los equipos más críticos pesan más. Se oculta mientras haya poca información."
        />
      ),
      size: 120,
      meta: center,
      enableSorting: false,
      // null when the index is not visible (contracts §10.5).
      cell: ({ row }) => {
        const { deficiency } = row.original.control
        return <Text size="sm">{deficiency === null ? '—' : percent(deficiency)}</Text>
      },
    },
    {
      id: 'coverage',
      header: () => (
        <HeaderHint
          label="Información"
          hint="Qué parte de lo que corresponde revisar en este control tiene información vigente. Con poca información, la deficiencia es menos representativa."
        />
      ),
      size: 130,
      meta: center,
      enableSorting: false,
      cell: ({ row }) => {
        const { coverage, evaluated_pairs, pending_pairs, warning } = row.original.control
        return (
          <Stack gap={0} align="center">
            <Group gap={4} wrap="nowrap">
              <Text size="sm">{percent(coverage)}</Text>
              {/* An icon, not a badge: the badge made this row taller than the rest. */}
              {warning && (
                <Hint hint={WARNING_HINT}>
                  <Box
                    component="span"
                    tabIndex={0}
                    role="img"
                    aria-label="Información limitada"
                    c="orange"
                    style={{ display: 'inline-flex' }}
                    onClick={event => event.stopPropagation()}
                  >
                    <AlertTriangle size={14} strokeWidth={1.75} />
                  </Box>
                </Hint>
              )}
            </Group>
            <Text size="xs" c="dimmed">
              {evaluated_pairs} de {evaluated_pairs + pending_pairs}
            </Text>
          </Stack>
        )
      },
    },
    {
      id: 'scope',
      header: 'Alcance',
      size: 190,
      enableSorting: false,
      // The chevron says the row opens something.
      cell: ({ row }) => (
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Text size="sm" lh={1.3}>
            {row.original.scope}
          </Text>
          <ChevronRight size={16} strokeWidth={1.5} color="var(--mantine-color-dimmed)" />
        </Group>
      ),
    },
  ]
}

/** 👍/👎 on the AI explanations; absent where nobody may vote (a platform admin visiting). */
export type VoteProps = {
  pending: boolean
  onVote: (requestId: string, input: AiFeedbackInput) => void
}

/** Why a missing answer matters; deterministic on purpose (no AI for Pendientes). */
const PENDING_HINT =
  'Mientras falte, SIAM no puede saber si esto cumple: no suma deficiencia ni la descarta, y reduce la información disponible del control.'

function ControlDetail({
  group,
  explanation,
  maturityUnknown,
  vote,
  asOrganization,
}: {
  group: ControlGroup
  explanation?: ExplanationView
  maturityUnknown?: boolean
  vote?: VoteProps
  asOrganization?: string
}) {
  return (
    <Stack gap="lg">
      <ControlFacts
        control={group.control}
        scope={group.deficiencies.length ? scopeOf(group, 'deficiencies') : null}
      />
      {explanation && group.deficiencies.length > 0 && (
        <ControlExplanation
          explanation={explanation}
          maturityUnknown={maturityUnknown}
          footer={
            vote && explanation.request_id ? (
              <ExplanationVote
                vote={explanation.my_vote}
                pending={vote.pending}
                onVote={input => vote.onVote(explanation.request_id!, input)}
              />
            ) : undefined
          }
        />
      )}
      {group.deficiencies.length > 0 && (
        <Stack gap="xs">
          <Text fw={650}>En qué se basa</Text>
          <RiskItemLines items={group.deficiencies} asOrganization={asOrganization} />
        </Stack>
      )}
      {group.pending.length > 0 && (
        <Stack gap="xs">
          <Text fw={650}>Falta información</Text>
          <Text size="sm" c="dimmed">
            {PENDING_HINT}
          </Text>
          <RiskItemLines items={group.pending} asOrganization={asOrganization} />
        </Stack>
      )}
      {!group.deficiencies.length && !group.pending.length && (
        <Text size="sm" c="dimmed">
          Sin deficiencias de prioridad media o mayor en lo evaluado.
        </Text>
      )}
    </Stack>
  )
}

/**
 * Plan risk-score «Controles»: the table of controls; a row opens the control in full in a side
 * drawer, with «Anterior» / «Siguiente» to move along the table without closing it.
 */
export function RiskControls({
  controls,
  deficiencies,
  pending,
  explanations,
  maturityUnknown,
  vote,
  asOrganization,
}: {
  controls: RiskEvaluationDTO['controls']
  deficiencies: DeficiencyItemDTO[]
  pending: PendingItemDTO[]
  explanations?: Record<string, ExplanationView>
  maturityUnknown?: boolean
  vote?: VoteProps
  asOrganization?: string
}) {
  const [filter, setFilter] = useState<ControlFilter>('deficiencies')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const groups = useMemo(
    () => groupByControl(controls, deficiencies, pending),
    [controls, deficiencies, pending]
  )
  const rows = useMemo<Row[]>(
    () => filterGroups(groups, filter).map(group => ({ ...group, scope: scopeOf(group, filter) })),
    [groups, filter]
  )
  const open = useCallback((row: Row) => setOpenKey(row.control.control_key), [])
  const columns = useMemo(() => controlColumns(open), [open])

  // «Anterior» / «Siguiente» start the next control from its top, not where the last one was left.
  const detailRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // To the very top of the drawer's own scroll: scrollIntoView left the nav under its sticky header.
    detailRef.current?.closest('.mantine-Drawer-content')?.scrollTo?.({ top: 0 })
  }, [openKey])

  const index = rows.findIndex(row => row.control.control_key === openKey)
  const current = index >= 0 ? rows[index] : null
  const previous = index > 0 ? rows[index - 1] : null
  const next = index >= 0 && index < rows.length - 1 ? rows[index + 1] : null

  if (!controls.length) return null
  return (
    <Card withBorder radius="lg" p="lg">
      <Group justify="space-between" align="center" mb="md" gap="sm">
        <Text fw={750}>Controles</Text>
        <SegmentedControl
          value={filter}
          onChange={value => setFilter(value as ControlFilter)}
          data={FILTERS}
        />
      </Group>
      {rows.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">
          {EMPTY[filter]}
        </Text>
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          minWidth={820}
          maxHeight="none"
          onRowClick={open}
        />
      )}
      <Drawer
        opened={Boolean(current)}
        onClose={() => setOpenKey(null)}
        position="right"
        size="min(760px, 100vw)"
        title={
          current && (
            <Group gap="xs">
              {current.priority && <PriorityBadge priority={current.priority} />}
              <Text fw={700}>{controlTitle(current.control.control_key)}</Text>
              <Text size="sm" c="dimmed">
                {current.control.control_key}
              </Text>
            </Group>
          )
        }
      >
        {current && (
          <Stack gap="lg" id="risk-control-detail" ref={detailRef}>
            <Group justify="space-between" gap="xs">
              <Button
                variant="subtle"
                leftSection={<ChevronLeft size={16} />}
                disabled={!previous}
                onClick={() => previous && open(previous)}
              >
                Anterior
              </Button>
              <Text size="xs" c="dimmed">
                {index + 1} de {rows.length}
              </Text>
              <Button
                variant="subtle"
                rightSection={<ChevronRight size={16} />}
                disabled={!next}
                onClick={() => next && open(next)}
              >
                Siguiente
              </Button>
            </Group>
            <ControlDetail
              // A fresh detail per control: «Ver N más» does not carry over.
              key={current.control.control_key}
              group={current}
              explanation={explanations?.[current.control.control_key]}
              maturityUnknown={maturityUnknown}
              vote={vote}
              asOrganization={asOrganization}
            />
          </Stack>
        )}
      </Drawer>
    </Card>
  )
}
