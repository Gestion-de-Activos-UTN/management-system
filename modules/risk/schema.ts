import { z } from 'zod'
import { AI_FEEDBACK_REASONS, AI_FEEDBACK_VOTES } from '@/collections/AiFeedback'

// Shared by the vote buttons of an AI explanation and POST /v1/risk/explanations/:id/feedback.
export const AiFeedbackSchema = z
  .object({
    vote: z.enum(AI_FEEDBACK_VOTES),
    reason: z.enum(AI_FEEDBACK_REASONS).optional(),
  })
  .refine(value => (value.vote === 'down') === Boolean(value.reason), {
    message: 'Selecciona un motivo solo al marcar que no sirvió.',
    path: ['reason'],
  })
export type AiFeedbackInput = z.infer<typeof AiFeedbackSchema>
