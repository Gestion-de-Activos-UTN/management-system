'use client'

import { useMemo } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { ActionIcon, Group, Menu, Stack, Text, Tooltip } from '@mantine/core'
import { Info, Pause, Play, SlidersHorizontal, Sparkles } from 'lucide-react'
import { DataTable } from '@/components/ui/DataTable'
import { StatusBadge } from '@/components/ui/StatusBadge'
import {
  AI_ORGANIZATION_STATUS_LABELS,
  AI_ORGANIZATION_STATUS_TONES,
  INACTIVE_ORGANIZATION_LABEL,
  INACTIVE_ORGANIZATION_TONE,
} from '../ai-status-labels'
import { errorBreakdown, formatCount, formatUsd } from '../format'
import type { AiRunUse } from '../schema'
import type { AiUsageResponse } from '../service'

type Row = AiUsageResponse['organizations'][number]

const RUN_USES: { use: AiRunUse; label: string; today: 'explanation' | 'asset' }[] = [
  { use: 'explanations', label: 'Explicaciones', today: 'explanation' },
  { use: 'asset_types', label: 'Tipos de activo', today: 'asset' },
]

/** Why «Generar ahora» cannot run that use for the organization, or null when it can. */
function runBlocked(row: Row, today: 'explanation' | 'asset'): string | null {
  if (!row.is_active) return 'Organización inactiva'
  if (row.ai.suspended) return 'IA suspendida'
  const { used, limit } = row.today[today]
  if (limit === null) return 'Uso apagado'
  if (used >= limit) return 'Tope de hoy agotado'
  return null
}

/** «3 / 30 explicaciones», centered; red at the cap, dimmed when the use is off. */
const today = (value: { used: number; limit: number | null }, label: string) => (
  <Text
    size="sm"
    ta="center"
    c={value.limit === null ? 'dimmed' : value.used >= value.limit ? 'red' : undefined}
  >
    {value.limit === null ? `${value.used} · apagado` : `${value.used} / ${value.limit}`}{' '}
    <Text span size="xs" c="dimmed">
      {label}
    </Text>
  </Text>
)

export function AiUsageTable({
  rows,
  isLoading,
  onToggleSuspend,
  onEditLimits,
  onRun,
  runningId,
}: {
  rows: Row[]
  isLoading: boolean
  onToggleSuspend: (row: Row) => void
  onEditLimits: (row: Row) => void
  onRun: (row: Row, use: AiRunUse) => void
  /** Organization whose «Generar ahora» is being sent: its menu waits for the answer. */
  runningId: string | null
}) {
  const columns = useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Organización',
        cell: ({ row }) => (
          <Group gap="xs" wrap="nowrap">
            <Text size="sm">{row.original.name}</Text>
            {!row.original.is_active && (
              <StatusBadge
                tone={INACTIVE_ORGANIZATION_TONE}
                label={INACTIVE_ORGANIZATION_LABEL}
                size="sm"
              />
            )}
          </Group>
        ),
      },
      {
        id: 'requests',
        accessorFn: row => row.usage.requests,
        header: 'Requests',
        meta: { align: 'center' },
        cell: ({ row }) => {
          const { requests, failed, errors } = row.original.usage
          const lines = errorBreakdown(errors)
          const failedText = (
            <Text
              size="xs"
              c={failed ? 'red' : 'dimmed'}
              style={lines.length ? { cursor: 'help' } : undefined}
            >
              {formatCount(failed)} fallidas
            </Text>
          )
          return (
            <Stack gap={0} align="center">
              <Text size="sm">{formatCount(requests)}</Text>
              {lines.length ? (
                <Tooltip
                  multiline
                  w={260}
                  label={
                    <Stack gap={2}>
                      {lines.map(line => (
                        <Text key={line.kind} size="xs">
                          {line.count} · {line.label}
                        </Text>
                      ))}
                    </Stack>
                  }
                >
                  {failedText}
                </Tooltip>
              ) : (
                failedText
              )}
            </Stack>
          )
        },
      },
      {
        id: 'cost',
        accessorFn: row => row.usage.cost,
        header: 'Costo',
        meta: { align: 'center' },
        cell: ({ row }) => (
          <Stack gap={0} align="center">
            <Text size="sm">{formatUsd(row.original.usage.cost)}</Text>
            <Text size="xs" c="dimmed">
              {formatCount(row.original.usage.tokens_in + row.original.usage.tokens_out)} tokens
            </Text>
          </Stack>
        ),
      },
      {
        id: 'today',
        header: () => (
          <Tooltip
            multiline
            w={280}
            label="El cupo diario se reinicia a las 00:00 UTC (21:00 de Argentina). Cuenta generadas y fallidas, igual que el job."
          >
            <Group gap={4} wrap="nowrap" justify="center">
              Hoy (UTC)
              <Info size={14} strokeWidth={1.5} />
            </Group>
          </Tooltip>
        ),
        meta: { align: 'center' },
        enableSorting: false,
        cell: ({ row }) => (
          <Stack gap={0} align="center">
            {today(row.original.today.explanation, 'explicaciones')}
            {today(row.original.today.asset, 'activos')}
          </Stack>
        ),
      },
      {
        id: 'status',
        header: 'IA',
        meta: { align: 'center' },
        enableSorting: false,
        cell: ({ row }) =>
          row.original.ai.suspended ? (
            <Tooltip multiline w={280} label={row.original.ai.suspended_reason ?? 'Sin motivo'}>
              {/* StatusBadge does not forward a ref: the span anchors the tooltip and takes focus. */}
              <span tabIndex={0} style={{ display: 'inline-block' }}>
                <StatusBadge
                  tone={AI_ORGANIZATION_STATUS_TONES.suspended}
                  label={AI_ORGANIZATION_STATUS_LABELS.suspended}
                />
              </span>
            </Tooltip>
          ) : (
            <StatusBadge
              tone={AI_ORGANIZATION_STATUS_TONES.active}
              label={AI_ORGANIZATION_STATUS_LABELS.active}
            />
          ),
      },
      {
        id: 'actions',
        header: 'Acciones',
        meta: { align: 'center' },
        enableSorting: false,
        cell: ({ row }) => {
          const suspended = row.original.ai.suspended
          const label = suspended ? 'Reanudar IA' : 'Suspender IA'
          return (
            <Group gap={6} justify="center" wrap="nowrap">
              <Tooltip label={label}>
                <ActionIcon
                  variant="light"
                  size="md"
                  color={suspended ? undefined : 'red'}
                  aria-label={`${label} de ${row.original.name}`}
                  onClick={() => onToggleSuspend(row.original)}
                >
                  {suspended ? (
                    <Play size={16} strokeWidth={1.5} />
                  ) : (
                    <Pause size={16} strokeWidth={1.5} />
                  )}
                </ActionIcon>
              </Tooltip>
              <Menu position="bottom-end" withinPortal>
                <Tooltip label="Generar ahora">
                  <Menu.Target>
                    <ActionIcon
                      variant="light"
                      size="md"
                      aria-label={`Generar IA ahora para ${row.original.name}`}
                      loading={runningId === row.original.id}
                    >
                      <Sparkles size={16} strokeWidth={1.5} />
                    </ActionIcon>
                  </Menu.Target>
                </Tooltip>
                <Menu.Dropdown>
                  <Menu.Label>Generar ahora, sin esperar</Menu.Label>
                  {RUN_USES.map(item => {
                    const blocked = runBlocked(row.original, item.today)
                    return (
                      <Menu.Item
                        key={item.use}
                        disabled={blocked !== null}
                        onClick={() => onRun(row.original, item.use)}
                      >
                        <Text size="sm">{item.label}</Text>
                        {blocked && (
                          <Text size="xs" c="dimmed">
                            {blocked}
                          </Text>
                        )}
                      </Menu.Item>
                    )
                  })}
                </Menu.Dropdown>
              </Menu>
              <Tooltip label="Topes diarios">
                <ActionIcon
                  variant="light"
                  size="md"
                  aria-label={`Topes diarios de IA de ${row.original.name}`}
                  onClick={() => onEditLimits(row.original)}
                >
                  <SlidersHorizontal size={16} strokeWidth={1.5} />
                </ActionIcon>
              </Tooltip>
            </Group>
          )
        },
      },
    ],
    [onToggleSuspend, onEditLimits, onRun, runningId]
  )
  return (
    <DataTable
      columns={columns}
      data={rows}
      isLoading={isLoading}
      emptyLabel="Sin organizaciones"
      minWidth={720}
    />
  )
}
