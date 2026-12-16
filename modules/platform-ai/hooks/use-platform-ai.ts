'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { HttpError } from '@/lib/http-client'
import { notify } from '@/lib/notify'
import { showApiError } from '@/lib/notify-error'
import type { AiRunUse, OrganizationAiUpdate, PlatformAiDefaultsInput } from '../schema'
import {
  getAiHealth,
  getAiKey,
  getAiUsage,
  runOrganizationAi,
  updateOrganizationAi,
  updatePlatformAiDefaults,
} from '../service'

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

/** Sidebar dot and page alert: local database only, refreshed at most every 5 minutes. */
export function useAiHealth(enabled = true) {
  return useQuery({
    queryKey: ['platform-admin', 'ai', 'health'],
    queryFn: getAiHealth,
    staleTime: 5 * 60_000,
    enabled,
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

/** «Generar ahora»: queues a forced run; the job picks it up within a minute. */
export function useRunOrganizationAi() {
  const queryClient = useQueryClient()
  return useMutation<unknown, HttpError, { id: string; use: AiRunUse }>({
    mutationFn: ({ id, use }) => runOrganizationAi(id, use),
    onSuccess: () => {
      notify({
        color: 'green',
        title: 'Generación en cola.',
        message: 'Corre en el próximo minuto; actualiza para ver el uso.',
      })
      return queryClient.invalidateQueries({ queryKey: ['platform-admin'] })
    },
    onError: error => showApiError(error, 'No se pudo encolar la generación'),
  })
}
