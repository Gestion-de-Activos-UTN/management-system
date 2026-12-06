'use client'

import { useQuery } from '@tanstack/react-query'
import { getAssetTypeSuggestion } from '../service'

/** Refetches while the AI suggestion is pending: the job runs every 10 minutes. */
export function useAssetTypeSuggestion(id: string) {
  return useQuery({
    queryKey: ['assets', id, 'type-suggestion'],
    queryFn: () => getAssetTypeSuggestion(id),
    enabled: !!id,
    refetchInterval: query => (query.state.data?.origin === 'awaiting_ai' ? 60_000 : false),
  })
}
