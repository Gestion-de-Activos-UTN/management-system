import type { CollectionConfig } from 'payload'
import { SCANNED_ASSET_TYPE_VALUES } from '@/domain/assets/asset-types'
import { AI_ERROR_KINDS } from '@/domain/ai/openrouter'

/**
 * One row per request sent to OpenRouter (documentation/planes/capa-llm): explanations and type
 * suggestions, generated or failed. Append-only; only the AI jobs write and only server endpoints
 * read it, always filtered by organization. Rows double as cost record, daily-cap counter, history
 * for measurement and the entity of the ai_processing AuditLog events.
 *
 * ponytail: no retention, the table grows forever. With real use, delete rows older than 13 months
 * except the latest generated one per control (explanations) or fingerprint (asset types), which
 * the portal still shows; ai-feedback rows pointing to a deleted request go with it.
 */
export const AiRequests: CollectionConfig = {
  slug: 'ai-requests',
  access: {
    create: () => false,
    read: () => false,
    update: () => false,
    delete: () => false,
  },
  admin: { hidden: true },
  indexes: [
    { fields: ['organization', 'kind', 'control_key', 'createdAt'] },
    { fields: ['organization', 'kind', 'fingerprint'] },
    { fields: ['organization', 'kind', 'asset', 'createdAt'] },
    { fields: ['organization', 'kind', 'createdAt'] },
  ],
  fields: [
    { name: 'organization', type: 'relationship', relationTo: 'organizations', required: true },
    { name: 'office', type: 'relationship', relationTo: 'offices' },
    {
      name: 'kind',
      type: 'select',
      options: ['control_explanation', 'asset_type'],
      required: true,
    },
    { name: 'control_key', type: 'text' },
    { name: 'asset', type: 'relationship', relationTo: 'assets' },
    { name: 'fingerprint', type: 'text', required: true },
    { name: 'outcome', type: 'select', options: ['generated', 'failed'], required: true },
    { name: 'error_code', type: 'select', options: [...AI_ERROR_KINDS] },
    // Validated output: Explanation for controls, AssetTypeSuggestion for assets.
    { name: 'output', type: 'json' },
    // Denormalized for the asset list and the accuracy measurement.
    { name: 'suggested_type', type: 'select', options: [...SCANNED_ASSET_TYPE_VALUES] },
    { name: 'model', type: 'text', required: true },
    { name: 'prompt_version', type: 'text', required: true },
    { name: 'grounding_version', type: 'text' },
    { name: 'tokens_in', type: 'number' },
    { name: 'tokens_out', type: 'number' },
    // USD reported by OpenRouter for every attempt of this request.
    { name: 'cost', type: 'number' },
    { name: 'generation_id', type: 'text' },
  ],
}
