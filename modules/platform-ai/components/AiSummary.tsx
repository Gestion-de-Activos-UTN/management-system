import type { ReactNode } from 'react'
import { Paper, SimpleGrid, Text, Title } from '@mantine/core'
import { BarChart } from '@mantine/charts'
import { Bot, ScanSearch, ThumbsDown, ThumbsUp } from 'lucide-react'
import { MetricsStrip } from '@/components/ui/MetricsStrip'
import type { Hits } from '@/domain/ai/asset-accuracy'
import { formatCount, formatUsd } from '../format'
import type { AiUsageResponse } from '../service'

// «Resumen» of the platform AI page (docs/ai-layer.md §9). Two charts, one measure each (never a
// shared axis); feedback and accuracy are single numbers, so they go as figures, not charts.
// Colors validated with the dataviz validator: blue.7 / red.6 pass CVD in light and dark;
// pine.6 alone fails the chroma floor next to red, so it is only used for the one-series chart.

const FEEDBACK_REASON_LABELS = {
  incorrect: 'tiene errores',
  unclear: 'poco clara',
  not_applicable: 'no aplica',
} as const

const shortDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`

const rate = ([hit, miss]: Hits) =>
  hit + miss ? `${Math.round((100 * hit) / (hit + miss))} %` : '—'
const rateDetail = ([hit, miss]: Hits, what: string) =>
  hit + miss ? `${hit} de ${hit + miss} ${what}` : 'Sin casos todavía'

function ChartCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Paper withBorder radius="lg" p="md">
      <Title order={5} mb="sm">
        {title}
      </Title>
      {children}
    </Paper>
  )
}

/** Feedback and accuracy figures. */
export function AiQualityMetrics({ data }: { data: AiUsageResponse }) {
  const { feedback, accuracy } = data
  const votes = feedback.up + feedback.down
  const reasons = (Object.keys(FEEDBACK_REASON_LABELS) as (keyof typeof FEEDBACK_REASON_LABELS)[])
    .filter(reason => feedback.reasons[reason] > 0)
    .map(reason => `${feedback.reasons[reason]} ${FEEDBACK_REASON_LABELS[reason]}`)
    .join(' · ')

  return (
    <div>
      <Text size="sm" c="dimmed" mb={6}>
        Valoraciones del período y precisión sobre los {formatCount(accuracy.confirmed)} tipos de
        activo confirmados por personas.
      </Text>
      <MetricsStrip
        isPending={false}
        metrics={[
          {
            key: 'up',
            icon: ThumbsUp,
            value: votes ? `${Math.round((100 * feedback.up) / votes)} %` : '—',
            label: 'explicaciones útiles',
            description: votes ? `${feedback.up} de ${votes} votos` : 'Sin votos en el período',
          },
          {
            key: 'down',
            icon: ThumbsDown,
            value: votes ? formatCount(feedback.down) : '—',
            label: 'no sirvieron',
            description: votes ? reasons || 'Sin motivos' : 'Sin votos en el período',
          },
          {
            key: 'heuristic',
            icon: ScanSearch,
            value: rate(accuracy.likely),
            label: 'heurística «probable» acierta',
            description: `${rateDetail(accuracy.likely, 'activos')} · «posible»: ${rate(accuracy.possible)}`,
          },
          {
            key: 'ai',
            icon: Bot,
            value: rate(accuracy.ai),
            label: 'IA acierta',
            description: rateDetail(accuracy.ai, 'sugerencias'),
          },
        ]}
      />
    </div>
  )
}

/** Daily cost and daily requests (generated vs failed) of the period. */
export function AiUsageCharts({ data }: { data: AiUsageResponse }) {
  const daily = data.daily.map(day => ({ ...day, day: shortDate(day.date) }))
  return (
    <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
      <ChartCard title="Costo por día">
        <BarChart
          h={220}
          data={daily}
          dataKey="day"
          series={[{ name: 'cost', label: 'Costo', color: 'pine.6' }]}
          valueFormatter={formatUsd}
          gridAxis="y"
          tickLine="none"
          barProps={{ radius: [4, 4, 0, 0] }}
        />
      </ChartCard>
      <ChartCard title="Requests por día">
        <BarChart
          h={220}
          data={daily}
          dataKey="day"
          type="stacked"
          withLegend
          legendProps={{ verticalAlign: 'top', height: 32 }}
          series={[
            { name: 'generated', label: 'Generadas', color: 'blue.7' },
            { name: 'failed', label: 'Fallidas', color: 'red.6' },
          ]}
          valueFormatter={formatCount}
          gridAxis="y"
          tickLine="none"
          barProps={{ stroke: 'var(--mantine-color-body)', strokeWidth: 1 }}
        />
      </ChartCard>
    </SimpleGrid>
  )
}
