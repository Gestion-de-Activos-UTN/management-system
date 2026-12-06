import { listResource } from '@/lib/list-resource'
import { httpClient } from '@/lib/http-client'
import type { Asset } from '@/app/types/payload-types'
import type { AssetBusinessFields, AssetIdentification } from './schema'
import type { AssetSuggestionView } from '@/domain/ai/asset-suggestions'

export function listAssets(params?: { asOrganization?: string; officeId?: string | null }) {
  return listResource<Asset>('/api/assets', {
    depth: '1',
    'where[deleted_at][exists]': 'false',
    asOrganization: params?.asOrganization,
    'where[office][equals]': params?.officeId ?? undefined,
  })
}

export function getAsset(id: string) {
  return httpClient.get<Asset>(`/api/assets/${id}`, { depth: '1' })
}

// Solo el bloque de negocio — los campos técnicos son read-only en UI (RF-55) y el servidor los
// rechaza igual vía technicalFieldAccess si alguna vez se colaran acá.
export function updateAsset(id: string, data: Partial<AssetBusinessFields>) {
  return httpClient.patch<Asset>(`/api/v1/assets/${id}/business`, data)
}

// Apaga el badge "NEW" de la tabla la primera vez que alguien entra al detalle. Nunca se llama
// dos veces con intención (ver useMarkAssetViewed) — un re-scan jamás pasa por acá.
export function markAssetViewed(id: string) {
  return httpClient.patch<Asset>(`/api/assets/${id}`, { first_viewed_at: new Date().toISOString() })
}

// Apaga el badge "CHANGED" (no sticky, a diferencia de first_viewed_at: un re-scan futuro con
// cambios reales lo vuelve a prender — ver collections/Assets/index.ts).
export function markAssetChangesViewed(id: string) {
  return httpClient.patch<Asset>(`/api/assets/${id}`, { technical_changed_at: null })
}

// Endpoint dedicado (no el PATCH genérico de arriba): togglea identified sin tocar el resto de
// los campos, y es el único camino legítimo para pasar identified de false a true (ver
// collections/Assets/hooks/rejectBusinessEditsBeforeIdentified.ts).
export function identifyAsset(id: string, identification: AssetIdentification) {
  return httpClient.patch<Asset>(`/api/v1/assets/${id}/identify`, identification)
}

// Vuelve el asset a 'pending' sin tocar alias/location/criticality/owner/confirmed_type/
// authorization_status (quedan guardados para prepopular si se vuelve a identificar, pero dejan
// de contar en cálculos que filtran por identified/identification_status — ver
// domain/inventories/createInventorySnapshot.ts).
export function unidentifyAsset(id: string) {
  return httpClient.patch<Asset>(`/api/v1/assets/${id}/unidentify`, {})
}

/** Heuristic and AI type suggestion of a network asset, with its visible origin. */
export function getAssetTypeSuggestion(id: string) {
  return httpClient.get<AssetSuggestionView>(`/api/v1/assets/${id}/type-suggestion`)
}
