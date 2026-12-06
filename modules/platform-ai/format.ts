import type { UsageTotals } from '@/domain/ai/usage'
import { AI_ERROR_LABELS } from './ai-error-labels'

export const formatUsd = (value: number) => `USD ${value.toFixed(value >= 1 ? 2 : 4)}`
export const formatCount = (value: number) => value.toLocaleString('es-AR')

/** Failed requests of a period, one line per kind, most frequent first. */
export const errorBreakdown = (errors: UsageTotals['errors']) =>
  (Object.entries(errors) as [keyof typeof AI_ERROR_LABELS, number][])
    .sort(([, a], [, b]) => b - a)
    .map(([kind, count]) => ({ kind, count, ...AI_ERROR_LABELS[kind] }))
