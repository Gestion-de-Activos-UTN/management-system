'use client'

import { ModalLayout } from '@/components/ui/ModalLayout'
import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button, Collapse, Group, Modal, Select, SimpleGrid, Text, TextInput } from '@mantine/core'
import type { Asset } from '@/app/types/payload-types'
import { CRITICALITY_OPTIONS } from '@/lib/enum-labels'
import {
  AssetIdentificationFormSchema,
  type AssetIdentificationForm,
  normalizeAssetIdentificationForm,
  UNKNOWN_IDENTIFICATION_VALUE,
} from '../schema'
import { useIdentifyAsset } from '../hooks/use-identify-asset'
import { useAssetTypeSuggestion } from '../hooks/use-asset-type-suggestion'
import { AssetTypeSuggestionNote } from './AssetTypeSuggestionNote'
import { SCANNED_ASSET_TYPE_OPTIONS } from '@/domain/assets/asset-types'
import { memberCoversOffice, type OrgMember } from '@/modules/users/service'
import { MemberSelect } from '@/modules/users/components/MemberSelect'
import { relationId } from '@/lib/relationId'

export function AssetIdentificationModal({
  asset,
  members,
  opened,
  onClose,
}: {
  asset: Asset
  members: OrgMember[]
  opened: boolean
  onClose: () => void
}) {
  const identify = useIdentifyAsset()
  const suggestion = useAssetTypeSuggestion(String(asset.id)).data
  const suggestedType =
    asset.inferred_type && asset.inferred_type !== 'unknown' ? asset.inferred_type : null
  const {
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    getFieldState,
    formState: { errors },
  } = useForm<AssetIdentificationForm>({
    // Errores mientras se escribe (p. ej. caracteres no permitidos en alias o ubicación).
    mode: 'onChange',
    resolver: zodResolver(AssetIdentificationFormSchema),
    defaultValues: {
      confirmed_type: (asset.confirmed_type ??
        suggestedType ??
        'other') as AssetIdentificationForm['confirmed_type'],
      authorization_status:
        asset.authorization_status === 'unauthorized' ? 'unauthorized' : 'authorized',
      owner:
        typeof asset.owner === 'string'
          ? asset.owner
          : (asset.owner?.id ?? UNKNOWN_IDENTIFICATION_VALUE),
      criticality: asset.criticality ?? UNKNOWN_IDENTIFICATION_VALUE,
      alias: asset.alias ?? null,
      location: asset.location ?? null,
    },
  })
  const authorizationStatus = watch('authorization_status')
  const officeId = relationId(asset.office)
  const eligibleOwners = members.filter(member => memberCoversOffice(member, officeId))
  const suggestionMessage = asset.is_scanner_host
    ? 'Evidencia de clasificación: este dispositivo aloja el escáner de SIAM.'
    : asset.inferred_type === 'gateway'
      ? 'Evidencia de clasificación: este dispositivo coincide con la puerta de enlace de la red.'
      : asset.inference_confidence === 'unknown'
        ? 'El escaneo no aportó evidencia suficiente para sugerir un tipo de dispositivo.'
        : `Clasificación sugerida: ${suggestedType ?? 'no determinada'} (confianza ${asset.inference_confidence ?? 'desconocida'}).`

  useEffect(() => {
    if (!opened) reset()
  }, [opened, reset])

  // Heuristic and AI disagree: no type is preselected, the person chooses (capa-llm §2.6).
  const disagree = suggestion?.origin === 'disagree'
  useEffect(() => {
    if (opened && disagree && !asset.confirmed_type && !getFieldState('confirmed_type').isDirty)
      setValue('confirmed_type', null as unknown as AssetIdentificationForm['confirmed_type'])
  }, [opened, disagree, asset.confirmed_type, getFieldState, setValue])

  const submit = handleSubmit(formValue => {
    const identification = normalizeAssetIdentificationForm(formValue)
    identify.mutate({ id: String(asset.id), identification }, { onSuccess: onClose })
  })

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Text component="span" size="lg" fw={700}>
          {asset.identification_status === 'confirmed'
            ? 'Editar identificación del activo'
            : 'Identificación del activo'}
        </Text>
      }
      centered
      size="lg"
    >
      <form onSubmit={submit} noValidate>
        <ModalLayout
          gap="md"
          footer={
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" loading={identify.isPending}>
                Confirmar activo
              </Button>
            </Group>
          }
        >
          <Text size="sm" c="dimmed">
            {suggestionMessage} Revisa la clasificación y completa la información de negocio
            disponible.
          </Text>
          {suggestion && (
            <AssetTypeSuggestionNote rules={suggestion.heuristic} suggestion={suggestion} />
          )}
          <Collapse in={authorizationStatus === 'unauthorized'}>
            <Text size="sm" c="orange.8">
              Un dispositivo no autorizado no tiene responsable ni criticidad de negocio asignados.
              Esos campos se borrarán al guardar.
            </Text>
          </Collapse>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Controller
              name="confirmed_type"
              control={control}
              render={({ field }) => (
                <Select
                  label="Tipo de dispositivo"
                  withAsterisk
                  data={[...SCANNED_ASSET_TYPE_OPTIONS]}
                  value={field.value}
                  onChange={field.onChange}
                  error={errors.confirmed_type?.message}
                />
              )}
            />
            <Controller
              name="authorization_status"
              control={control}
              render={({ field }) => (
                <Select
                  label="Estado de autorización"
                  withAsterisk
                  data={[
                    { value: 'authorized', label: 'Autorizado' },
                    { value: 'unauthorized', label: 'No autorizado' },
                  ]}
                  value={field.value}
                  onChange={field.onChange}
                  error={errors.authorization_status?.message}
                />
              )}
            />
          </SimpleGrid>
          {/* Grilla propia para poder plegar responsable y criticidad juntos: el modal está
              centrado y un cambio de alto brusco lo hacía saltar verticalmente. */}
          <Collapse in={authorizationStatus === 'authorized'}>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Controller
                name="owner"
                control={control}
                render={({ field }) => (
                  <MemberSelect
                    label="Responsable del activo"
                    members={eligibleOwners}
                    emptyOption={{
                      value: UNKNOWN_IDENTIFICATION_VALUE,
                      label: 'Sin asignar o desconocido',
                    }}
                    value={field.value ?? UNKNOWN_IDENTIFICATION_VALUE}
                    onChange={field.onChange}
                    error={errors.owner?.message}
                  />
                )}
              />
              <Controller
                name="criticality"
                control={control}
                render={({ field }) => (
                  <Select
                    label="Criticidad de negocio"
                    data={[
                      { value: UNKNOWN_IDENTIFICATION_VALUE, label: 'Aún no evaluado' },
                      ...CRITICALITY_OPTIONS,
                    ]}
                    value={field.value ?? UNKNOWN_IDENTIFICATION_VALUE}
                    onChange={field.onChange}
                    error={errors.criticality?.message}
                  />
                )}
              />
            </SimpleGrid>
          </Collapse>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Controller
              name="alias"
              control={control}
              render={({ field }) => (
                <TextInput
                  label="Alias (opcional)"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  error={errors.alias?.message}
                />
              )}
            />
            <Controller
              name="location"
              control={control}
              render={({ field }) => (
                <TextInput
                  label="Ubicación (opcional)"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  error={errors.location?.message}
                />
              )}
            />
          </SimpleGrid>
        </ModalLayout>
      </form>
    </Modal>
  )
}
