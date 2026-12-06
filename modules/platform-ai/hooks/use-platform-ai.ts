'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { HttpError } from '@/lib/http-client'
import { notify } from '@/lib/notify'
import { showApiError } from '@/lib/notify-error'
import type { OrganizationAiUpdate, PlatformAiDefaultsInput } from '../schema'
import { getAiKey, getAiUsage, updateOrganizationAi, updatePlatformAiDefaults } from '../service'

export function useAiUsage(days: number) {
  return useQuery({
    queryKey: ['platform-admin', 'ai', 'usage', days],
    queryFn: () => getAiUsage(days),
  })
}

/** Separate from the usage: switching the period never calls OpenRouter again. */
export function useAiKey() {
  return useQuery({
    queryKey: ['platform-admin', 'ai', 'key'],
    queryFn: getAiKey,
    staleTime: 5 * 60_000,
  })
}

export function useUpdateOrganizationAi(successTitle: string) {
  const queryClient = useQueryClient()
  return useMutation<unknown, HttpError, { id: string; input: OrganizationAiUpdate }>({
    mutationFn: ({ id, input }) => updateOrganizationAi(id, input),
    onSuccess: () => {
      notify({ color: 'green', title: successTitle })
      return queryClient.invalidateQueries({ queryKey: ['platform-admin'] })
    },
    onError: error => showApiError(error, 'No se pudo guardar la configuración de IA'),
  })
}

export function useUpdatePlatformAiDefaults() {
  const queryClient = useQueryClient()
  return useMutation<unknown, HttpError, PlatformAiDefaultsInput>({
    mutationFn: updatePlatformAiDefaults,
    onSuccess: () => {
      notify({ color: 'green', title: 'Topes por defecto guardados.' })
      return queryClient.invalidateQueries({ queryKey: ['platform-admin'] })
    },
    onError: error => showApiError(error, 'No se pudieron guardar los topes por defecto'),
  })
}
