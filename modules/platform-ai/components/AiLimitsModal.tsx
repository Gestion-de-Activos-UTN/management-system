'use client'

import { useState } from 'react'
import { Button, Group, Modal, Select } from '@mantine/core'
import { ModalLayout } from '@/components/ui/ModalLayout'
import { useSingleSubmission } from '@/components/ui/use-single-submission'
import { useUpdateOrganizationAi, useUpdatePlatformAiDefaults } from '../hooks/use-platform-ai'
import type { AiUsageResponse } from '../service'

type Row = AiUsageResponse['organizations'][number]
type Use = 'explanation' | 'asset'
export type AiLimitsTarget = { kind: 'platform' } | { kind: 'organization'; organization: Row }

const USE_LABEL: Record<Use, string> = {
  explanation: 'Explicaciones de controles',
  asset: 'Sugerencia de tipo de activo',
}
const FIELD = { explanation: 'explanation_daily_limit', asset: 'asset_daily_limit' } as const

/**
 * Daily caps from a closed list: of one organization («Por defecto» = the platform default) or the
 * platform defaults («Por defecto» = the environment cap).
 */
export function AiLimitsModal({
  target,
  data,
  onClose,
}: {
  target: AiLimitsTarget | null
  data: AiUsageResponse
  onClose: () => void
}) {
  const title =
    target?.kind === 'organization'
      ? `Topes diarios de IA · ${target.organization.name}`
      : 'Topes diarios de IA por defecto'
  // Here and not in the form: the modal must not close while the request is in flight.
  const updateOrganization = useUpdateOrganizationAi('Topes de IA guardados.')
  const updateDefaults = useUpdatePlatformAiDefaults()
  const pending = updateOrganization.isPending || updateDefaults.isPending
  return (
    <Modal
      opened={Boolean(target)}
      onClose={onClose}
      title={title}
      centered
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
    >
      {target && (
        <LimitsForm
          key={target.kind === 'organization' ? target.organization.id : 'platform'}
          target={target}
          data={data}
          updateOrganization={updateOrganization}
          updateDefaults={updateDefaults}
          pending={pending}
          onClose={onClose}
        />
      )}
    </Modal>
  )
}

// Predefined caps per organization and day; 0 turns the use off. A stored value outside the list
// (set before or through the API) is still offered so it is never lost silently.
const PRESETS = [10, 30, 50, 100, 200, 500]
const DEFAULT = 'default'

function LimitField({
  use,
  value,
  inherited,
  onChange,
}: {
  use: Use
  value: number | null
  inherited: number | null
  onChange: (value: number | null) => void
}) {
  const presets =
    value === null || value === 0 || PRESETS.includes(value)
      ? PRESETS
      : [...PRESETS, value].sort((a, b) => a - b)
  return (
    <Select
      label={USE_LABEL[use]}
      allowDeselect={false}
      disabled={inherited === null}
      placeholder={inherited === null ? 'Apagado en el entorno' : undefined}
      value={inherited === null ? null : value === null ? DEFAULT : String(value)}
      onChange={next => onChange(!next || next === DEFAULT ? null : Number(next))}
      data={[
        {
          value: DEFAULT,
          label: `Por defecto (${inherited === 0 ? 'apagado' : `${inherited} por día`})`,
        },
        ...presets.map(preset => ({ value: String(preset), label: `${preset} por día` })),
        { value: '0', label: 'Apagado' },
      ]}
    />
  )
}

function LimitsForm({
  target,
  data,
  updateOrganization,
  updateDefaults,
  pending,
  onClose,
}: {
  target: AiLimitsTarget
  data: AiUsageResponse
  updateOrganization: ReturnType<typeof useUpdateOrganizationAi>
  updateDefaults: ReturnType<typeof useUpdatePlatformAiDefaults>
  pending: boolean
  onClose: () => void
}) {
  const organization = target.kind === 'organization' ? target.organization : null
  const current = organization ? organization.ai : data.defaults
  const [values, setValues] = useState<Record<Use, number | null>>({
    explanation: current.explanation_daily_limit,
    asset: current.asset_daily_limit,
  })
  const submission = useSingleSubmission()

  // What «Por defecto» resolves to: the platform default for an organization, else the env cap.
  const inherited = (use: Use) => {
    const env = data.environment[use]?.daily_limit ?? null
    if (env === null) return null
    const platform = data.defaults[FIELD[use]]
    return organization && platform !== null ? platform : env
  }

  const save = () =>
    submission.run(async () => {
      const limits = {
        explanation_daily_limit: values.explanation,
        asset_daily_limit: values.asset,
      }
      try {
        if (organization)
          await updateOrganization.mutateAsync({
            id: organization.id,
            input: { suspended: organization.ai.suspended, ...limits },
          })
        else await updateDefaults.mutateAsync(limits)
      } catch {
        return // the hook's onError already shows the toast
      }
      submission.succeed()
      onClose()
    })

  return (
    <ModalLayout
      footer={
        <Group justify="flex-end" gap="xs">
          <Button variant="default" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={pending} onClick={save}>
            Guardar
          </Button>
        </Group>
      }
    >
      {(['explanation', 'asset'] as const).map(use => {
        return (
          <LimitField
            key={use}
            use={use}
            value={values[use]}
            inherited={inherited(use)}
            onChange={value => setValues(previous => ({ ...previous, [use]: value }))}
          />
        )
      })}
    </ModalLayout>
  )
}
