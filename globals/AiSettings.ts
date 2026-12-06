import type { GlobalConfig } from 'payload'

// Platform-wide AI defaults (docs/ai-layer.md §9). Only POST /v1/platform-admin/ai/defaults writes
// it, audited. A null cap means the environment one (SIAM_AI_*_DAILY_LIMIT).
export const AiSettings: GlobalConfig = {
  slug: 'ai-settings',
  admin: { hidden: true },
  access: { read: () => false, update: () => false },
  fields: [
    { name: 'explanation_daily_limit', type: 'number', min: 0, max: 10_000 },
    { name: 'asset_daily_limit', type: 'number', min: 0, max: 10_000 },
  ],
}
