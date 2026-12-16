'use client'

import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  Alert,
  Anchor,
  Card,
  Flex,
  Group,
  Progress,
  RingProgress,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
} from '@mantine/core'
import { PageHeader } from '@/components/ui/PageHeader'
import { OfficeRiskSelectionNotice } from '@/modules/offices/components/OfficeRiskSelectionNotice'
import { useConcreteOfficeId } from '@/modules/offices/hooks/use-concrete-office-id'
import { formatDateTime } from '@/lib/format-date'
import { RISK_VISIBILITY_LABEL } from '@/lib/enum-labels'
import { useLatestRisk } from '@/modules/risk/hooks/use-latest-risk'
import { useVoteExplanation } from '@/modules/risk/hooks/use-vote-explanation'
import { RiskControls } from '@/modules/risk/components/RiskControls'
import { SurveyPending } from '@/modules/risk/components/RiskItems'
import { RiskScopeExplanation } from '@/modules/risk/components/RiskScopeExplanation'
import { RiskAlerts } from '@/modules/risk/components/RiskAlerts'
import { TopRiskAssets } from '@/modules/risk/components/TopRiskAssets'
import { RiskBandBadge } from '@/modules/risk/components/RiskBandBadge'
import { RISK_BAND_COLOR, RISK_SCORE_MEANING, RISK_SCORE_SCALE } from '@/modules/risk/risk-labels'
import { indexVisible } from '@/domain/risk/deficiency-index'
import { portalHref } from '@/lib/portal-href'
import { CreateRelatedTaskButton } from '@/modules/tasks/components/CreateRelatedTaskButton'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { getRiskCalculationMessage } from '@/modules/risk/risk-calculation-message'
import { useTenantContext } from '@/modules/auth/hooks/use-tenant-context'

export default function RiskScorePage() {
  const searchParams = useSearchParams()
  const asOrganization = searchParams.get('asOrganization') ?? undefined
  const evaluationId = searchParams.get('evaluation') ?? undefined
  const tenant = useTenantContext(asOrganization)
  const { officeId, ready, requiresOfficeSelection } = useConcreteOfficeId(asOrganization)
  const voteMutation = useVoteExplanation()
  const query = useLatestRisk({
    officeId,
    asOrganization,
    evaluationId,
    enabled: ready,
  })
  const data = query.data?.evaluation
  const calculationMessage =
    !evaluationId && !query.isPending && !query.isError
      ? getRiskCalculationMessage(query.data?.recalculation, Boolean(data))
      : null
  const inventoryHref = portalHref('/portal/inventory', asOrganization)

  if (requiresOfficeSelection)
    return (
      <Stack gap="xl">
        <PageHeader title="Índice de deficiencias" />
        <OfficeRiskSelectionNotice />
      </Stack>
    )

  return (
    <Stack gap="xl">
      {evaluationId && (
        <Alert color="blue" title="Evaluación histórica">
          Esta es la evidencia que originó la tarea. El puntaje vigente puede ser diferente.
        </Alert>
      )}
      <PageHeader
        title="Índice de deficiencias"
        description="Una vista simple de los problemas de seguridad detectados y de la información que todavía falta revisar."
        rightSection={
          data?.id ? (
            <CreateRelatedTaskButton
              reference={{ relationTo: 'risk-evaluations', value: String(data.id) }}
              asOrganization={asOrganization}
            />
          ) : undefined
        }
      />
      <RiskScopeExplanation scope={query.data?.scope} />
      {query.data?.scope === 'assigned_offices' &&
        !data?.id &&
        !query.isPending &&
        !query.isError &&
        tenant.data?.permissions.tasks.includes('create') && (
          <Text size="sm" c="dimmed">
            Selecciona una oficina para crear una tarea relacionada con su evaluación.
          </Text>
        )}
      {query.isError && <Alert color="red">No se pudo cargar la última evaluación.</Alert>}
      {calculationMessage && (
        <Alert color={calculationMessage.color} title={calculationMessage.title}>
          {calculationMessage.message}
        </Alert>
      )}
      {query.isPending ? (
        <Skeleton height={260} />
      ) : !data ? (
        evaluationId && !query.isError ? (
          <Alert color="gray">No se encontró esta evaluación histórica.</Alert>
        ) : null
      ) : (
        <>
          {!indexVisible(data.visibility) && (
            <Alert color="orange" title="Datos insuficientes">
              Completa las revisiones pendientes, identifica dispositivos y mantén activo el agente
              para poder mostrar el índice.
            </Alert>
          )}
          {data.visibility === 'preliminary' && (
            <Alert color="yellow" title="Resultado preliminar">
              La información disponible es menor al 80 %: el índice se muestra como orientación, sin
              banda.
            </Alert>
          )}
          <Card withBorder radius="lg" p="xl">
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="xl">
              <Stack gap="md" style={{ minWidth: 0 }}>
                <Text fw={700}>Índice de deficiencias</Text>
                <Flex
                  direction={{ base: 'column', sm: 'row' }}
                  gap="lg"
                  align={{ base: 'center', sm: 'flex-start' }}
                >
                  <RingProgress
                    size={120}
                    thickness={12}
                    style={{ flexShrink: 0 }}
                    // Without a band (preliminary result) the ring stays neutral instead of alarming.
                    sections={[
                      {
                        value: data.index ?? 0,
                        color: data.band ? RISK_BAND_COLOR[data.band] : 'gray',
                      },
                    ]}
                    label={
                      <Text ta="center" fw={800} fz={30}>
                        {data.index === null ? '—' : Math.round(data.index)}
                      </Text>
                    }
                  />
                  <Stack gap="xs" w="100%" style={{ flex: 1, minWidth: 0 }}>
                    {data.band && <RiskBandBadge band={data.band} />}
                    {data.index !== null && !data.band && (
                      <StatusBadge tone="neutral" label="Preliminar" />
                    )}
                    <Text size="sm">
                      {data.index === null
                        ? 'Todavía no hay información suficiente para calcularlo.'
                        : RISK_SCORE_MEANING}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {RISK_SCORE_SCALE}. Cuanto más alto, mayor es la prioridad de mejora.
                    </Text>
                  </Stack>
                </Flex>
              </Stack>
              <Stack gap="md" style={{ minWidth: 0 }}>
                <Group justify="space-between">
                  <Text fw={700}>Información disponible</Text>
                  <Text>{data.coverage === null ? '—' : `${Math.round(data.coverage)}/100`}</Text>
                </Group>
                <Progress value={data.coverage ?? 0} color="pine" />
                <Group justify="space-between">
                  <Text fw={700}>Dispositivos sin identificar</Text>
                  <Text>{data.counts.assets.unidentified}</Text>
                </Group>
                {data.counts.assets.unidentified > 0 && (
                  <Anchor component={Link} href={inventoryHref} size="sm">
                    Identificarlos en el inventario
                  </Anchor>
                )}
                <Text size="sm">
                  Estado del resultado: {RISK_VISIBILITY_LABEL[data.visibility]}
                </Text>
                <Text size="xs" c="dimmed">
                  {data.counts.pairs.not_evaluable} comprobaciones sin información suficiente
                  {data.counts.assets.authorization_pending > 0 &&
                    ` · ${data.counts.assets.authorization_pending} con autorización pendiente`}
                  {data.counts.assets.excluded_from_assessment > 0 &&
                    ` · ${data.counts.assets.excluded_from_assessment} dispositivos fuera de las revisiones`}
                  {data.counts.network.pending_services > 0 &&
                    ` · ${data.counts.network.pending_services} servicios de red pendientes en ${data.counts.network.assets_with_pending_services} equipos`}
                </Text>
              </Stack>
            </SimpleGrid>
          </Card>
          <RiskAlerts evaluation={data} inventoryHref={inventoryHref} />
          <SurveyPending
            items={query.data?.pending.filter(item => item.group === 'survey') ?? []}
            asOrganization={asOrganization}
          />
          <RiskControls
            controls={data.controls}
            deficiencies={query.data?.deficiencies ?? []}
            pending={query.data?.pending ?? []}
            explanations={query.data?.explanations}
            maturityUnknown={query.data?.maturity_unknown}
            // A platform admin visiting the organization does not vote.
            vote={
              asOrganization
                ? undefined
                : {
                    pending: voteMutation.isPending,
                    onVote: (requestId, input) => voteMutation.mutate({ requestId, input }),
                  }
            }
            asOrganization={asOrganization}
          />
          <TopRiskAssets assets={data.top_assets} />
          <Text size="sm" c="dimmed">
            Último cálculo: {formatDateTime(data.evaluated_at)}
          </Text>
        </>
      )}
    </Stack>
  )
}
