'use client'

import { Divider, Group, List, Paper, Stack, Text } from '@mantine/core'
import { AlertTriangle, ListChecks, Sparkles } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { formatDateTime } from '@/lib/format-date'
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
    <Stack gap={4}>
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

type Motive = NonNullable<ExplanationView['text']>['motivos'][number]

/** One motive: SIAM's label as heading (never model text), then why, what could happen, what to do. */
function MotiveBlock({ motive }: { motive: Motive }) {
  return (
    <Stack gap="xs">
      <div>
        <Text size="sm" fw={650}>
          {motive.titulo}
        </Text>
        {motive.detalle && (
          <Text size="xs" c="dimmed">
            {motive.detalle}
          </Text>
        )}
      </div>
      <Text size="sm">{motive.por_que}</Text>
      <Section
        icon={<AlertTriangle size={14} strokeWidth={1.5} aria-hidden />}
        title="Qué podría pasar"
      >
        {/* Mantine's reset hides markers: set them explicitly. */}
        <List size="sm" spacing={4} listStyleType="disc" withPadding>
          {motive.consecuencias.map(item => (
            <List.Item key={item}>{item}</List.Item>
          ))}
        </List>
      </Section>
      <Section icon={<ListChecks size={14} strokeWidth={1.5} aria-hidden />} title="Qué hacer">
        <List size="sm" spacing={4} type="ordered" listStyleType="decimal" withPadding>
          {motive.acciones.map(item => (
            <List.Item key={item}>{item}</List.Item>
          ))}
        </List>
      </Section>
    </Stack>
  )
}

/**
 * The AI explanation of a control, when there is one (plan capa-llm §1.4): a summary and one block
 * per motive, always as plain text (never HTML), labelled and dated. What SIAM computed is always
 * shown beside it, by the caller.
 */
export function ControlExplanation({
  explanation,
  maturityUnknown,
  footer,
}: {
  explanation?: ExplanationView
  maturityUnknown?: boolean
  /** Rendered under the text, e.g. the vote. */
  footer?: ReactNode
}) {
  if (!explanation) return null
  if (explanation.status === 'pending')
    return (
      <Text size="xs" c="dimmed">
        Explicación de IA en preparación.
      </Text>
    )
  const { text } = explanation
  if ((explanation.status !== 'current' && explanation.status !== 'stale') || !text) return null
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="md">
        <Stack gap={4}>
          <Group gap={6} wrap="nowrap" align="flex-start">
            <Sparkles size={14} strokeWidth={1.5} aria-hidden />
            <Text size="xs" c="dimmed">
              {AI_LABEL}
              {explanation.generated_at ? ` · ${formatDateTime(explanation.generated_at)}` : ''}
            </Text>
          </Group>
          {explanation.status === 'stale' && (
            <Text size="xs" c="orange">
              Hay cambios desde esta explicación; se actualizará en breve.
            </Text>
          )}
          {explanation.partial && (
            <Text size="xs" c="dimmed">
              Explicación de la organización: se muestra solo lo que corresponde a este alcance.
            </Text>
          )}
          {maturityUnknown && (
            <Text size="xs" c="dimmed">
              Las acciones son generales: la organización todavía no completó su perfil de madurez.
            </Text>
          )}
        </Stack>
        {text.resumen && (
          <Text size="sm" fw={600}>
            {text.resumen}
          </Text>
        )}
        {text.motivos.map((motive, index) => (
          <Fragment key={motive.motivo}>
            {index > 0 && <Divider />}
            <MotiveBlock motive={motive} />
          </Fragment>
        ))}
        {footer}
      </Stack>
    </Paper>
  )
}
