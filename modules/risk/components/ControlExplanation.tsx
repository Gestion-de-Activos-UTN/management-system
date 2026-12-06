'use client'

import { Group, List, Paper, Stack, Text } from '@mantine/core'
import { AlertTriangle, ListChecks, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatDateTime } from '@/lib/format-date'
import type { Explanation } from '@/domain/ai/validate-explanation'
import type { ExplanationView } from '@/domain/ai/explanations'

const AI_LABEL = 'Generado por IA. Puede contener errores; los valores los calcula SIAM.'

function Section({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <Stack gap={6}>
      <Group gap={6} wrap="nowrap">
        {icon}
        <Text size="sm" fw={600}>
          {title}
        </Text>
      </Group>
      {children}
    </Stack>
  )
}

/** The AI text, always as plain text (never HTML), labelled and dated. */
function AiText({
  text,
  generatedAt,
  stale,
}: {
  text: Explanation
  generatedAt?: string
  stale?: boolean
}) {
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group gap={6} wrap="nowrap" align="flex-start">
          <Sparkles size={14} strokeWidth={1.5} aria-hidden />
          <Text size="xs" c="dimmed">
            {AI_LABEL}
            {generatedAt ? ` · ${formatDateTime(generatedAt)}` : ''}
          </Text>
        </Group>
        {stale && (
          <Text size="xs" c="orange">
            Hay cambios desde esta explicación; se actualizará en breve.
          </Text>
        )}
        <Text size="sm" fw={600}>
          {text.resumen}
        </Text>
        <Text size="sm">{text.por_que}</Text>
        <Stack gap="md">
          <Section
            icon={<AlertTriangle size={16} strokeWidth={1.5} aria-hidden />}
            title="Qué podría pasar"
          >
            {/* Mantine's reset hides markers: set them explicitly. */}
            <List size="sm" spacing={4} listStyleType="disc" withPadding>
              {text.consecuencias.map(item => (
                <List.Item key={item}>{item}</List.Item>
              ))}
            </List>
          </Section>
          <Section icon={<ListChecks size={16} strokeWidth={1.5} aria-hidden />} title="Qué hacer">
            <List size="sm" spacing={4} type="ordered" listStyleType="decimal" withPadding>
              {text.acciones.map(item => (
                <List.Item key={item}>{item}</List.Item>
              ))}
            </List>
          </Section>
        </Stack>
      </Stack>
    </Paper>
  )
}

/**
 * The AI explanation of a control, when there is one (plan capa-llm §1.4). What SIAM computed is
 * always shown beside it, by the caller.
 */
export function ControlExplanation({ explanation }: { explanation?: ExplanationView }) {
  if (!explanation) return null
  if ((explanation.status === 'current' || explanation.status === 'stale') && explanation.text)
    return (
      <AiText
        text={explanation.text}
        generatedAt={explanation.generated_at}
        stale={explanation.status === 'stale'}
      />
    )
  if (explanation.status === 'pending')
    return (
      <Text size="xs" c="dimmed">
        Explicación de IA en preparación.
      </Text>
    )
  return null
}
