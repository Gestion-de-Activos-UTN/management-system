'use client'

import { ActionIcon, Group, Menu, Text, Tooltip } from '@mantine/core'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import type { AiVote } from '@/domain/ai/ai-feedback'
import type { AiFeedbackInput } from '../schema'

export const AI_FEEDBACK_REASON_LABEL: Record<NonNullable<AiFeedbackInput['reason']>, string> = {
  incorrect: 'Tiene errores',
  unclear: 'Es poco clara',
  not_applicable: 'No aplica a la organización',
}

/** 👍/👎 under an AI explanation; 👎 asks for a reason from a closed list. */
export function ExplanationVote({
  vote,
  pending,
  onVote,
}: {
  vote?: AiVote
  pending: boolean
  onVote: (input: AiFeedbackInput) => void
}) {
  const send = (input: AiFeedbackInput) => {
    // A second click while the first is in flight never reaches the API.
    if (!pending) onVote(input)
  }
  return (
    <Group gap="xs" justify="flex-end">
      <Text size="xs" c="dimmed">
        {vote?.vote === 'down' && vote.reason
          ? `Marcaste: ${AI_FEEDBACK_REASON_LABEL[vote.reason]}.`
          : vote?.vote === 'up'
            ? 'Marcaste que te sirvió.'
            : '¿Te sirvió esta explicación?'}
      </Text>
      <Tooltip label="Me sirvió">
        <ActionIcon
          variant={vote?.vote === 'up' ? 'filled' : 'light'}
          size="md"
          aria-label="Me sirvió"
          aria-pressed={vote?.vote === 'up'}
          disabled={pending}
          onClick={() => send({ vote: 'up' })}
        >
          <ThumbsUp size={16} strokeWidth={1.5} />
        </ActionIcon>
      </Tooltip>
      <Menu position="bottom-end" withinPortal>
        <Tooltip label="No me sirvió">
          <Menu.Target>
            <ActionIcon
              variant={vote?.vote === 'down' ? 'filled' : 'light'}
              size="md"
              aria-label="No me sirvió"
              aria-pressed={vote?.vote === 'down'}
              disabled={pending}
            >
              <ThumbsDown size={16} strokeWidth={1.5} />
            </ActionIcon>
          </Menu.Target>
        </Tooltip>
        <Menu.Dropdown>
          <Menu.Label>¿Por qué no te sirvió?</Menu.Label>
          {(
            Object.keys(AI_FEEDBACK_REASON_LABEL) as Array<keyof typeof AI_FEEDBACK_REASON_LABEL>
          ).map(reason => (
            <Menu.Item key={reason} onClick={() => send({ vote: 'down', reason })}>
              {AI_FEEDBACK_REASON_LABEL[reason]}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
    </Group>
  )
}
