'use client'

import { useState } from 'react'
import { Button, Group, Modal, Text } from '@mantine/core'
import { Pause, Play } from 'lucide-react'
import { CharacterCountTextarea } from '@/components/ui/CharacterCountTextarea'
import { ModalLayout } from '@/components/ui/ModalLayout'
import { useUpdateOrganizationAi } from '../hooks/use-platform-ai'
import type { AiUsageResponse } from '../service'

type Row = AiUsageResponse['organizations'][number]

/** Suspends (with a required reason) or resumes one organization's AI. */
export function AiSuspendModal({
  organization,
  onClose,
}: {
  organization: Row | null
  onClose: () => void
}) {
  const suspending = !organization?.ai.suspended
  return (
    <Modal
      opened={Boolean(organization)}
      onClose={onClose}
      title={suspending ? 'Suspender IA' : 'Reanudar IA'}
      centered
    >
      {organization && (
        <SuspendForm key={organization.id} organization={organization} onClose={onClose} />
      )}
    </Modal>
  )
}

function SuspendForm({ organization, onClose }: { organization: Row; onClose: () => void }) {
  const suspending = !organization.ai.suspended
  const update = useUpdateOrganizationAi(suspending ? 'IA suspendida.' : 'IA reanudada.')
  const [reason, setReason] = useState('')
  const valid = !suspending || reason.trim().length >= 3
  const submit = () =>
    update.mutate(
      {
        id: organization.id,
        input: {
          suspended: suspending,
          ...(suspending ? { reason: reason.trim() } : {}),
          explanation_daily_limit: organization.ai.explanation_daily_limit,
          asset_daily_limit: organization.ai.asset_daily_limit,
        },
      },
      { onSuccess: onClose }
    )
  return (
    <ModalLayout
      footer={
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            color={suspending ? 'red' : undefined}
            disabled={!valid}
            loading={update.isPending}
            leftSection={
              suspending ? (
                <Pause size={16} strokeWidth={1.5} />
              ) : (
                <Play size={16} strokeWidth={1.5} />
              )
            }
            onClick={submit}
          >
            {suspending ? 'Suspender' : 'Reanudar'}
          </Button>
        </Group>
      }
    >
      {suspending ? (
        <>
          <Text size="sm">
            <strong>{organization.name}</strong> deja de enviar datos a OpenRouter. En su portal se
            ve solo el texto de SIAM, sin explicaciones ni sugerencias de IA. Acá se sigue viendo su
            historial.
          </Text>
          <CharacterCountTextarea
            label="Motivo"
            description="Queda en la auditoría. La organización no lo ve."
            required
            autosize
            minRows={3}
            maxLength={500}
            value={reason}
            onChange={event => setReason(event.currentTarget.value)}
          />
        </>
      ) : (
        <Text size="sm">
          <strong>{organization.name}</strong> vuelve a generar explicaciones y sugerencias de IA en
          la próxima corrida de los jobs (cada 10 minutos), dentro de sus topes diarios.
        </Text>
      )}
    </ModalLayout>
  )
}
