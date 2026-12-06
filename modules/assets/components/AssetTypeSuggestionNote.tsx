'use client'

import { Group, List, Stack, Text } from '@mantine/core'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { formatDateTime } from '@/lib/format-date'
import { SCANNED_ASSET_TYPE_OPTIONS } from '@/domain/assets/asset-types'
import type { AssetSuggestionView } from '@/domain/ai/asset-suggestions'
import {
  SUGGESTION_CONFIDENCE_LABEL,
  SUGGESTION_ORIGIN_LABEL,
  SUGGESTION_ORIGIN_TONE,
  evidenceSignalLabel,
} from '../asset-type-suggestion-labels'

const TYPE_LABEL = new Map<string, string>(
  SCANNED_ASSET_TYPE_OPTIONS.map(option => [option.value, option.label])
)
const typeLabel = (type: string | null) =>
  type ? (TYPE_LABEL.get(type) ?? type) : 'sin determinar'

/**
 * Where the suggested type comes from when the AI is involved. When the rules and the AI disagree
 * both are shown; a person always confirms the type.
 */
export function AssetTypeSuggestionNote({ suggestion }: { suggestion: AssetSuggestionView }) {
  const { origin, heuristic, ai } = suggestion
  // The rules alone: the identification card already says the type and what it is based on.
  if (origin === 'heuristic') return null
  return (
    <Stack gap={6}>
      <Group gap="xs" wrap="wrap">
        <StatusBadge
          tone={SUGGESTION_ORIGIN_TONE[origin]}
          label={SUGGESTION_ORIGIN_LABEL[origin]}
          size="sm"
        />
        {origin !== 'ai' && heuristic.type && (
          <Text size="sm">
            Según las reglas del escaneo: {typeLabel(heuristic.type)} (
            {heuristic.tier === 'likely' ? 'probable' : 'posible'})
          </Text>
        )}
        {ai && (
          <Text size="sm">
            IA: {typeLabel(ai.type)} (confianza {SUGGESTION_CONFIDENCE_LABEL[ai.confidence]})
          </Text>
        )}
      </Group>
      {ai && (
        <>
          {ai.signals.length > 0 && (
            <List size="xs" spacing={2} c="dimmed">
              {ai.signals.map(signal => (
                <List.Item key={signal.id}>{evidenceSignalLabel(signal)}</List.Item>
              ))}
            </List>
          )}
          <Text size="xs" c="dimmed">
            Sugerencia generada por IA el {formatDateTime(ai.generated_at)}. Puede equivocarse:
            confirma el tipo con el equipo.
          </Text>
        </>
      )}
    </Stack>
  )
}
