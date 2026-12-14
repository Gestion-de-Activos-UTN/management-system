'use client'

import { Alert, Stack, Table, Text } from '@mantine/core'
import { TriangleAlert } from 'lucide-react'
import { formatDateTime } from '@/lib/format-date'
import type { AssetSuggestionView } from '@/domain/ai/asset-suggestions'
import type { DeviceInferenceTier } from '@/domain/assets/inferDeviceCategory'
import {
  RULES_TIER_LABEL,
  SUGGESTION_CONFIDENCE_LABEL,
  assetTypeLabel,
} from '../asset-type-suggestion-labels'

export interface RulesSuggestion {
  type: string | null
  tier: DeviceInferenceTier
}

/**
 * Suggested type per source (scan rules, AI), each with its certainty, and a notice when they
 * disagree. A person always confirms the type. Shared by the asset detail and the identify modal.
 */
export function AssetTypeSuggestionNote({
  rules,
  suggestion,
}: {
  rules: RulesSuggestion
  suggestion?: AssetSuggestionView
}) {
  const origin = suggestion?.origin ?? 'heuristic'
  const ai = suggestion?.ai

  return (
    <Stack gap="sm">
      <Table verticalSpacing={6} horizontalSpacing="sm" layout="fixed">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w="34%">Fuente</Table.Th>
            <Table.Th>Tipo sugerido</Table.Th>
            <Table.Th w="22%">Certeza</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          <Table.Tr>
            <Table.Td>Reglas del escaneo</Table.Td>
            {rules.type && rules.tier !== 'unknown' ? (
              <>
                <Table.Td>{assetTypeLabel(rules.type)}</Table.Td>
                <Table.Td>{RULES_TIER_LABEL[rules.tier]}</Table.Td>
              </>
            ) : (
              <Table.Td colSpan={2} c="dimmed">
                Sin datos suficientes
              </Table.Td>
            )}
          </Table.Tr>
          {origin === 'awaiting_ai' && (
            <Table.Tr>
              <Table.Td>IA</Table.Td>
              <Table.Td colSpan={2} c="dimmed">
                Pendiente
              </Table.Td>
            </Table.Tr>
          )}
          {ai && (
            <Table.Tr>
              <Table.Td>
                IA
                <Text span size="xs" c="dimmed">
                  {' '}
                  · {formatDateTime(ai.generated_at)}
                </Text>
              </Table.Td>
              <Table.Td>{assetTypeLabel(ai.type)}</Table.Td>
              <Table.Td>{SUGGESTION_CONFIDENCE_LABEL[ai.confidence]}</Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
      {origin === 'disagree' && (
        <Alert
          variant="light"
          color="yellow"
          icon={<TriangleAlert size={16} strokeWidth={1.5} />}
          title="Las fuentes sugieren tipos distintos"
        >
          Confirma el tipo con el equipo antes de identificarlo.
        </Alert>
      )}
    </Stack>
  )
}
