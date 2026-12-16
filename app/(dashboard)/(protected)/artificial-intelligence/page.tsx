'use client'

import { useState } from 'react'
import {
  Alert,
  Button,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Table,
  Tabs,
  Text,
  Title,
} from '@mantine/core'
import {
  Building2,
  BarChart3,
  CircleAlert,
  Coins,
  RefreshCw,
  Send,
  Wallet,
  Zap,
} from 'lucide-react'
import { MetricsStrip } from '@/components/ui/MetricsStrip'
import { formatDateTime } from '@/lib/format-date'
import { PageHeader } from '@/components/ui/PageHeader'
import { AiLimitsModal, type AiLimitsTarget } from '@/modules/platform-ai/components/AiLimitsModal'
import { AiModelCards } from '@/modules/platform-ai/components/AiModelCards'
import { AiQualityMetrics, AiUsageCharts } from '@/modules/platform-ai/components/AiSummary'
import { AiSuspendModal } from '@/modules/platform-ai/components/AiSuspendModal'
import { AiUsageTable } from '@/modules/platform-ai/components/AiUsageTable'
import { errorBreakdown, formatCount, formatUsd } from '@/modules/platform-ai/format'
import {
  useAiHealth,
  useAiKey,
  useAiUsage,
  useRunOrganizationAi,
} from '@/modules/platform-ai/hooks/use-platform-ai'
import { AI_USAGE_PERIODS } from '@/modules/platform-ai/schema'
import type { AiKeyResponse, AiUsageResponse } from '@/modules/platform-ai/service'

type Row = AiUsageResponse['organizations'][number]

const KEY_FAILURE_TITLE = {
  account: 'La key de OpenRouter está fallando',
  no_compliant_provider: 'El modelo no tiene un proveedor que cumpla las exigencias',
} as const
const KEY_FAILURE_HINT = {
  account:
    'OpenRouter rechaza la key: sin crédito, inválida o con su tope agotado. Los jobs se detienen hasta que se resuelva.',
  no_compliant_provider:
    'Ningún proveedor del modelo ofrece hoy ZDR y salida estricta. Revisa el modelo configurado.',
} as const

function keyMetric(key: AiKeyResponse | undefined) {
  if (!key) return { value: '…', description: 'Consultando OpenRouter' }
  if (!key.configured) return { value: '—', description: 'Sin OPENROUTER_API_KEY' }
  if (!key.key) return { value: '—', description: 'No se pudo consultar OpenRouter' }
  if (key.key.limit === null)
    return { value: 'Sin tope', description: `Usado ${formatUsd(key.key.usage)}` }
  return {
    value: formatUsd(key.key.limit_remaining ?? 0),
    description: `De ${formatUsd(key.key.limit)} de tope de la key`,
  }
}

export default function AiPage() {
  const [days, setDays] = useState(30)
  const usage = useAiUsage(days)
  const key = useAiKey()
  const health = useAiHealth()
  const keyFailure = health.data?.active_key_failure
  const [suspendTarget, setSuspendTarget] = useState<Row | null>(null)
  const [limitsTarget, setLimitsTarget] = useState<AiLimitsTarget | null>(null)
  const run = useRunOrganizationAi()
  const total = usage.data?.total
  const balance = keyMetric(key.data)
  const keyData = key.data?.key
  const lowBalance =
    keyData?.limit != null &&
    keyData.limit_remaining != null &&
    keyData.limit_remaining < keyData.limit * 0.1
  const errors = total ? errorBreakdown(total.errors) : []

  return (
    <Stack gap="lg">
      <PageHeader
        title="Inteligencia artificial"
        description="Uso y costo de OpenRouter, y control de la IA por organización."
        rightSection={
          <Group gap="xs">
            <SegmentedControl
              value={String(days)}
              onChange={value => setDays(Number(value))}
              data={AI_USAGE_PERIODS.map(period => ({
                value: String(period),
                label: `${period} días`,
              }))}
            />
            <Button
              variant="light"
              leftSection={<RefreshCw size={16} strokeWidth={1.5} />}
              loading={usage.isFetching || key.isFetching || health.isFetching}
              onClick={() => void Promise.all([usage.refetch(), key.refetch(), health.refetch()])}
            >
              Actualizar
            </Button>
          </Group>
        }
      />

      {usage.isError && (
        <Alert color="red" title="No se pudo cargar el uso de IA">
          Actualiza la página para volver a intentar.
        </Alert>
      )}
      {keyFailure && (
        <Alert color="red" title={KEY_FAILURE_TITLE[keyFailure.error_code]}>
          {KEY_FAILURE_HINT[keyFailure.error_code]} Última falla: {formatDateTime(keyFailure.at)} (
          {health.data?.key_failures_24h} en las últimas 24 h).
        </Alert>
      )}
      {key.data?.configured && key.data.key === null && !key.isFetching && (
        <Alert color="red" title="OpenRouter no responde">
          No se pudo consultar el saldo de la key. Si persiste, las generaciones también van a
          fallar.
        </Alert>
      )}
      {lowBalance && (
        <Alert color="yellow" title="Queda menos del 10 % del tope de la key">
          Sin crédito, las llamadas fallan y la IA queda apagada sola hasta que se cargue.
        </Alert>
      )}

      <MetricsStrip
        isPending={usage.isPending}
        metrics={[
          {
            key: 'cost',
            icon: Coins,
            value: formatUsd(total?.cost ?? 0),
            label: `costo en ${days} días`,
            description: 'Lo que reporta OpenRouter',
          },
          {
            key: 'requests',
            icon: Send,
            value: formatCount(total?.requests ?? 0),
            label: 'requests',
            description: `${formatCount(total?.failed ?? 0)} fallidas`,
          },
          {
            key: 'tokens',
            icon: Zap,
            value: formatCount((total?.tokens_in ?? 0) + (total?.tokens_out ?? 0)),
            label: 'tokens',
            description: `${formatCount(total?.tokens_in ?? 0)} entrada · ${formatCount(total?.tokens_out ?? 0)} salida`,
          },
          {
            key: 'balance',
            icon: Wallet,
            value: balance.value,
            label: 'saldo de la key',
            description: balance.description,
          },
        ]}
      />

      <Tabs defaultValue="summary" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="summary" leftSection={<BarChart3 size={16} strokeWidth={1.5} />}>
            Resumen
          </Tabs.Tab>
          <Tabs.Tab value="organizations" leftSection={<Building2 size={16} strokeWidth={1.5} />}>
            Organizaciones
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="summary">
          <Stack gap="lg">
            {usage.data && (
              <AiModelCards
                data={usage.data}
                onEditDefaults={() => setLimitsTarget({ kind: 'platform' })}
              />
            )}
            {usage.data && <AiQualityMetrics data={usage.data} />}
            {errors.length > 0 && (
              <Paper withBorder radius="lg" p="md">
                <Group gap="xs" mb="xs">
                  <CircleAlert size={16} strokeWidth={1.5} />
                  <Title order={5}>Errores del período</Title>
                </Group>
                <Table>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Tipo</Table.Th>
                      <Table.Th ta="center">Cantidad</Table.Th>
                      <Table.Th>Qué hacer</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {errors.map(line => (
                      <Table.Tr key={line.kind}>
                        <Table.Td>{line.label}</Table.Td>
                        <Table.Td ta="center">{formatCount(line.count)}</Table.Td>
                        <Table.Td>
                          <Text size="sm" c="dimmed">
                            {line.hint}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Paper>
            )}
            {usage.data && <AiUsageCharts data={usage.data} />}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="organizations">
          <AiUsageTable
            rows={usage.data?.organizations ?? []}
            isLoading={usage.isPending}
            onToggleSuspend={setSuspendTarget}
            onEditLimits={organization => setLimitsTarget({ kind: 'organization', organization })}
            onRun={(organization, use) => {
              // A second click while the first is in flight is dropped here, before the API.
              if (!run.isPending) run.mutate({ id: organization.id, use })
            }}
            runningId={run.isPending ? (run.variables?.id ?? null) : null}
          />
        </Tabs.Panel>
      </Tabs>

      <AiSuspendModal organization={suspendTarget} onClose={() => setSuspendTarget(null)} />
      {usage.data && (
        <AiLimitsModal
          target={limitsTarget}
          data={usage.data}
          onClose={() => setLimitsTarget(null)}
        />
      )}
    </Stack>
  )
}
