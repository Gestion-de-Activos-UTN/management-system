import type { AiFeedback, AiRequest } from '@/app/types/payload-types'
import type { AiErrorKind } from './openrouter'

// Platform «IA» section: sums ai-requests rows of a period in TypeScript, typed with AiRequest
// instead of raw SQL over Payload's table names.
// ponytail: in-memory sum, bounded by the daily caps (~7 200 rows per organization in 90 days).
// If it ever weighs, move the sum to SQL with payload.db.tables behind this same function.

export type UsageRow = Pick<
  AiRequest,
  | 'organization'
  | 'kind'
  | 'outcome'
  | 'error_code'
  | 'tokens_in'
  | 'tokens_out'
  | 'cost'
  | 'createdAt'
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

export interface UsageDay {
  /** UTC day, YYYY-MM-DD. */
  date: string
  cost: number
  generated: number
  failed: number
}

/** One entry per UTC day of the period, oldest first; days without requests count zero. */
export function dailyAiUsage(rows: readonly UsageRow[], days: number, now: Date): UsageDay[] {
  const series: UsageDay[] = []
  const byDate = new Map<string, UsageDay>()
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10)
    const day = { date, cost: 0, generated: 0, failed: 0 }
    series.push(day)
    byDate.set(date, day)
  }
  for (const row of rows) {
    const day = byDate.get(row.createdAt.slice(0, 10))
    if (!day) continue
    day.cost += row.cost ?? 0
    day[row.outcome] += 1
  }
  return series
}

export type FeedbackRow = Pick<AiFeedback, 'vote' | 'reason'>

export interface FeedbackTotals {
  up: number
  down: number
  reasons: Record<NonNullable<AiFeedback['reason']>, number>
}

export function summarizeFeedback(rows: readonly FeedbackRow[]): FeedbackTotals {
  const totals: FeedbackTotals = {
    up: 0,
    down: 0,
    reasons: { incorrect: 0, unclear: 0, not_applicable: 0 },
  }
  for (const row of rows) {
    totals[row.vote] += 1
    if (row.vote === 'down' && row.reason) totals.reasons[row.reason] += 1
  }
  return totals
}
