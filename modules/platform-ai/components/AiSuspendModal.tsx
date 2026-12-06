'use client'

import { useState } from 'react'
import { Button, Group, Modal, Text } from '@mantine/core'
import { Pause, Play } from 'lucide-react'
import { CharacterCountTextarea } from '@/components/ui/CharacterCountTextarea'
import { ModalLayout } from '@/components/ui/ModalLayout'
import { useSingleSubmission } from '@/components/ui/use-single-submission'
import { textRuleError } from '@/lib/text-rules'
import { useUpdateOrganizationAi } from '../hooks/use-platform-ai'
import { OrganizationAiUpdateSchema } from '../schema'
import type { AiUsageResponse } from '../service'

type Row = AiUsageResponse['organizations'][number]
type Update = ReturnType<typeof useUpdateOrganizationAi>

// Required here (unwrap): the schema keeps it optional because only the domain knows when it applies.
const ReasonSchema = OrganizationAiUpdateSchema.shape.reason.unwrap()

/** Suspends (with a required reason) or resumes one organization's AI. */
export function AiSuspendModal({
  organization,
  onClose,
}: {
  organization: Row | null
  onClose: () => void
}) {
  const suspending = !organization?.ai.suspended
  // Here and not in the form: the modal must not close while the request is in flight.
  const update = useUpdateOrganizationAi(suspending ? 'IA suspendida.' : 'IA reanudada.')
  const pending = update.isPending
  return (
    <Modal
      opened={Boolean(organization)}
      onClose={onClose}
      title={suspending ? 'Suspender IA' : 'Reanudar IA'}
      centered
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
    >
      {organization && (
        <SuspendForm
          key={organization.id}
          organization={organization}
          update={update}
          onClose={onClose}
        />
      )}
    </Modal>
  )
}

function SuspendForm({
  organization,
  update,
  onClose,
}: {
  organization: Row
  update: Update
  onClose: () => void
}) {
  const suspending = !organization.ai.suspended
  const [reason, setReason] = useState('')
  const valid = !suspending || ReasonSchema.safeParse(reason).success
  const submission = useSingleSubmission()
  const submit = () =>
    submission.run(async () => {
      if (!valid) return
      try {
        await update.mutateAsync({
          id: organization.id,
          input: {
            suspended: suspending,
            ...(suspending ? { reason: reason.trim() } : {}),
            explanation_daily_limit: organization.ai.explanation_daily_limit,
            asset_daily_limit: organization.ai.asset_daily_limit,
          },
        })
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
          <Button variant="default" disabled={update.isPending} onClick={onClose}>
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
            error={textRuleError(reason, 'free')}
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
