import type { AiRequest } from '@/app/types/payload-types'
import type { AiErrorKind } from './openrouter'

// Platform «IA» section: sums ai-requests rows of a period in TypeScript, typed with AiRequest
// instead of raw SQL over Payload's table names.
// ponytail: in-memory sum, bounded by the daily caps (~7 200 rows per organization in 90 days).
// If it ever weighs, move the sum to SQL with payload.db.tables behind this same function.

export type UsageRow = Pick<
  AiRequest,
  'organization' | 'kind' | 'outcome' | 'error_code' | 'tokens_in' | 'tokens_out' | 'cost'
>

export interface UsageTotals {
  requests: number
  failed: number
  tokens_in: number
  tokens_out: number
  cost: number
  errors: Partial<Record<AiErrorKind, number>>
}

const emptyTotals = (): UsageTotals => ({
  requests: 0,
  failed: 0,
  tokens_in: 0,
  tokens_out: 0,
  cost: 0,
  errors: {},
})

function add(totals: UsageTotals, row: UsageRow) {
  totals.requests += 1
  totals.tokens_in += row.tokens_in ?? 0
  totals.tokens_out += row.tokens_out ?? 0
  totals.cost += row.cost ?? 0
  if (row.outcome !== 'failed') return
  totals.failed += 1
  if (row.error_code) totals.errors[row.error_code] = (totals.errors[row.error_code] ?? 0) + 1
}

/** Platform totals and one entry per organization that had requests in the period. */
export function summarizeAiUsage(rows: readonly UsageRow[]) {
  const total = emptyTotals()
  const byOrganization: Record<string, UsageTotals> = {}
  for (const row of rows) {
    const organizationId =
      typeof row.organization === 'object' ? String(row.organization.id) : String(row.organization)
    add(total, row)
    add((byOrganization[organizationId] ??= emptyTotals()), row)
  }
  return { total, byOrganization }
}
