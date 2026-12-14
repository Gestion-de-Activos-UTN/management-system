import type { CollectionConfig } from 'payload'

export const AI_FEEDBACK_VOTES = ['up', 'down'] as const
/** Closed list, no free text: nothing written by a person needs handling later. */
export const AI_FEEDBACK_REASONS = ['incorrect', 'unclear', 'not_applicable'] as const

/**
 * One vote (👍/👎) per person and AI explanation (docs/ai-layer.md §9). Only the feedback endpoint
 * writes and only server endpoints read it, always filtered by organization; a new vote replaces
 * the previous one.
 */
export const AiFeedback: CollectionConfig = {
  slug: 'ai-feedback',
  access: {
    create: () => false,
    read: () => false,
    update: () => false,
    delete: () => false,
  },
  admin: { hidden: true },
  indexes: [
    { fields: ['user', 'ai_request'], unique: true },
    { fields: ['organization', 'createdAt'] },
  ],
  fields: [
    { name: 'organization', type: 'relationship', relationTo: 'organizations', required: true },
    { name: 'user', type: 'relationship', relationTo: 'users', required: true },
    { name: 'ai_request', type: 'relationship', relationTo: 'ai-requests', required: true },
    { name: 'vote', type: 'select', options: [...AI_FEEDBACK_VOTES], required: true },
    // Required with 👎 (checked by the domain), never with 👍.
    { name: 'reason', type: 'select', options: [...AI_FEEDBACK_REASONS] },
  ],
}
