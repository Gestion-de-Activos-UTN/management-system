'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { HttpError } from '@/lib/http-client'
import { showApiError } from '@/lib/notify-error'
import type { AiFeedbackInput } from '../schema'
import { voteExplanation } from '../service'

/** 👍/👎 on an AI explanation; the latest-risk query brings the saved vote back. */
export function useVoteExplanation() {
  const queryClient = useQueryClient()
  return useMutation<unknown, HttpError, { requestId: string; input: AiFeedbackInput }>({
    mutationFn: ({ requestId, input }) => voteExplanation(requestId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['risk', 'latest'] }),
    onError: error => showApiError(error, 'No se pudo guardar tu valoración'),
  })
}
