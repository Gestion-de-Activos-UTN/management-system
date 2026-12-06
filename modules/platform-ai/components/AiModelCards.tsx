'use client'

import { ActionIcon, Group, Paper, SimpleGrid, Stack, Text, Tooltip } from '@mantine/core'
import { FileText, ScanSearch, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { AI_USE_STATUS_LABELS, AI_USE_STATUS_TONES } from '../ai-status-labels'
import type { AiUsageResponse, AiUseView } from '../service'

const USES: { key: 'explanation' | 'asset'; title: string; purpose: string; icon: LucideIcon }[] = [
  {
    key: 'explanation',
    title: 'Explicaciones de controles',
    purpose: 'Explica por qué un control tiene deficiencias y qué hacer.',
    icon: FileText,
  },
  {
    key: 'asset',
    title: 'Sugerencia de tipo de activo',
    purpose: 'Sugiere el tipo de un equipo de red cuando las reglas del escaneo no alcanzan.',
    icon: ScanSearch,
  },
]

/** `deepseek/deepseek-v4-flash-0731` → provider «Deepseek», model «deepseek-v4-flash-0731». */
function splitSlug(slug: string) {
  const [provider, ...rest] = slug.split('/')
  return { provider: provider.charAt(0).toUpperCase() + provider.slice(1), model: rest.join('/') }
}

function ModelCard({
  title,
  purpose,
  icon: Icon,
  use,
  platformDefault,
  onEditDefaults,
}: Omit<(typeof USES)[number], 'key'> & {
  use: AiUseView
  platformDefault: number | null
  onEditDefaults: () => void
}) {
  const slug = use && splitSlug(use.model)
  return (
    <Paper withBorder radius="lg" p="md">
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap">
            <Icon size={16} strokeWidth={1.5} style={{ opacity: 0.7 }} />
            <Text fw={600} size="sm">
              {title}
            </Text>
          </Group>
          <StatusBadge
            tone={AI_USE_STATUS_TONES[use ? 'on' : 'off']}
            label={AI_USE_STATUS_LABELS[use ? 'on' : 'off']}
          />
        </Group>
        <Text size="xs" c="dimmed">
          {purpose}
        </Text>
        {use && slug ? (
          <>
            <Text size="sm">
              <Text span fw={600}>
                {slug.provider}
              </Text>{' '}
              · {slug.model}
            </Text>
            <Group gap={4} wrap="nowrap">
              <Text size="xs" c="dimmed">
                Tope por defecto: {platformDefault ?? use.daily_limit} por organización y día
                {platformDefault === null ? ' (del entorno)' : ` (entorno: ${use.daily_limit})`}
              </Text>
              <Tooltip label="Cambiar los topes por defecto">
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  aria-label="Cambiar los topes diarios por defecto"
                  onClick={onEditDefaults}
                >
                  <SlidersHorizontal size={14} strokeWidth={1.5} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </>
        ) : (
          <Text size="sm" c="dimmed">
            Sin modelo configurado en el entorno: SIAM usa solo su texto o sus reglas.
          </Text>
        )}
      </Stack>
    </Paper>
  )
}

export function AiModelCards({
  data,
  onEditDefaults,
}: {
  data: AiUsageResponse
  onEditDefaults: () => void
}) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
      {USES.map(item => (
        <ModelCard
          key={item.key}
          title={item.title}
          purpose={item.purpose}
          icon={item.icon}
          use={data.environment[item.key]}
          platformDefault={data.defaults[`${item.key}_daily_limit`]}
          onEditDefaults={onEditDefaults}
        />
      ))}
    </SimpleGrid>
  )
}
