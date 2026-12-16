'use client'

import { ModalLayout } from '@/components/ui/ModalLayout'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Divider,
  Group,
  List,
  Modal,
  Select,
  SimpleGrid,
  Spoiler,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { InventoryIncidentsPanel } from './InventoryIncidentsPanel'
import { BackButton } from '@/components/ui/BackButton'
import { PageHeader } from '@/components/ui/PageHeader'
import { TechnicalText } from '@/components/ui/TechnicalText'
import { useOrgMembers } from '@/modules/users/hooks/use-org-members'
import { memberCoversOffice } from '@/modules/users/service'
import { MemberSelect } from '@/modules/users/components/MemberSelect'
import { CRITICALITY_OPTIONS, MANUAL_ASSET_STATUS_OPTIONS } from '@/lib/enum-labels'
import { formatDateTime, formatRelativeDays } from '@/lib/format-date'
import type { Asset } from '@/app/types/payload-types'
import {
  createAssetBusinessFieldsSchema,
  type AssetBusinessFields,
  UNKNOWN_IDENTIFICATION_VALUE,
} from '../schema'
import { useUpdateAsset } from '../hooks/use-update-asset'
import { useUnidentifyAsset } from '../hooks/use-unidentify-asset'
import { useMarkAssetViewed } from '../hooks/use-mark-asset-viewed'
import { useMarkAssetChangesViewed } from '../hooks/use-mark-asset-changes-viewed'
import {
  BadgeCheck,
  Briefcase,
  ChevronDown,
  ChevronRight,
  Fingerprint,
  Lock,
  Network,
  ScanSearch,
  Undo2,
} from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { IdentificationBadge } from './IdentificationBadge'
import { AssetIdentificationModal } from './AssetIdentificationModal'
import { AssetSecurityReviewCard } from '@/modules/assessments/components/AssetSecurityReviewCard'
import { CreateRelatedTaskButton } from '@/modules/tasks/components/CreateRelatedTaskButton'
import {
  DEVICE_CATEGORY_HELP,
  GENERIC_IDENTIFICATION_HELP,
  inferDeviceCategory,
} from '../inferDeviceCategory'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useAssetTypeSuggestion } from '../hooks/use-asset-type-suggestion'
import { AssetTypeSuggestionNote } from './AssetTypeSuggestionNote'
import {
  evidenceSignalParts,
  ruleSignalParts,
  type SignalParts,
} from '../asset-type-suggestion-labels'
import {
  AssessmentExclusionFields,
  AssessmentScopeHint,
} from '@/modules/assessments/components/AssessmentExclusionFields'

// Tentativa siempre, nunca se escribe a ningún campo — solo orienta al usuario en qué mirar para
// confirmar el tipo real de dispositivo. IP-only/IP+vendor es el caso común de un scan real (doc
// 05 "qué no asumir"), así que sin señal clara mostramos los pasos generales en vez de nada.
function EvidenceList({ title, items }: { title: string; items: SignalParts[] }) {
  if (items.length === 0) return null
  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed" tt="uppercase">
        {title}
      </Text>
      {items.map((item, index) => (
        <Group key={`${item.label}-${index}`} gap="sm" wrap="nowrap" align="baseline">
          <Text size="sm" style={{ flexShrink: 0 }}>
            {item.label}
          </Text>
          {item.value && (
            <TechnicalText size="sm" c="dimmed" truncate>
              {item.value}
            </TechnicalText>
          )}
        </Group>
      ))}
    </Stack>
  )
}

function IdentificationHelpCard({ asset }: { asset: Asset }) {
  const [evidenceOpen, setEvidenceOpen] = useState(false)
  const inference = inferDeviceCategory(asset)
  const suggestion = useAssetTypeSuggestion(String(asset.id)).data
  const ruleItems = inference.tier === 'unknown' ? [] : inference.signals.map(ruleSignalParts)
  const aiItems = suggestion?.ai?.signals.map(evidenceSignalParts) ?? []
  const evidenceCount = ruleItems.length + aiItems.length

  // Type-specific steps only when the sources agree; on disagreement or no type, the general ones.
  const helpType =
    suggestion?.origin === 'disagree'
      ? null
      : inference.tier !== 'unknown' && inference.category
        ? inference.category
        : (suggestion?.ai?.type ?? null)
  const steps =
    (helpType && (DEVICE_CATEGORY_HELP as Record<string, string[]>)[helpType]) ||
    GENERIC_IDENTIFICATION_HELP

  return (
    <Card withBorder padding="lg">
      <Stack gap="md">
        <Text fw={600}>Identificación sugerida</Text>
        <AssetTypeSuggestionNote
          rules={{ type: inference.category, tier: inference.tier }}
          suggestion={suggestion}
        />
        {evidenceCount > 0 && (
          <Stack gap="xs">
            <UnstyledButton
              onClick={() => setEvidenceOpen(open => !open)}
              aria-expanded={evidenceOpen}
            >
              <Group gap={6}>
                {evidenceOpen ? (
                  <ChevronDown size={16} strokeWidth={1.5} />
                ) : (
                  <ChevronRight size={16} strokeWidth={1.5} />
                )}
                <Text size="sm" fw={500}>
                  Evidencia observada ({evidenceCount})
                </Text>
              </Group>
            </UnstyledButton>
            <Collapse in={evidenceOpen}>
              <Stack gap="sm" pl="lg">
                <EvidenceList title="Reglas del escaneo" items={ruleItems} />
                <EvidenceList title="IA" items={aiItems} />
              </Stack>
            </Collapse>
          </Stack>
        )}
        <Stack gap={6}>
          <Text size="sm" fw={500}>
            Cómo confirmarlo
          </Text>
          <List type="ordered" size="sm" spacing={4}>
            {steps.map(step => (
              <List.Item key={step}>{step}</List.Item>
            ))}
          </List>
        </Stack>
        <Text size="xs" c="dimmed">
          Estimaciones automáticas a partir del escaneo, no un dato confirmado. La IA puede
          equivocarse.
        </Text>
      </Stack>
    </Card>
  )
}

function TechnicalContentRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(110px, 0.42fr) minmax(0, 1fr)',
        alignItems: 'start',
        gap: 'var(--mantine-spacing-sm)',
      }}
    >
      <Text size="xs" c="dimmed" fw={500} pt={2}>
        {label}
      </Text>
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  )
}

function TechnicalRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <TechnicalContentRow label={label}>
      <TechnicalText style={{ textAlign: 'left', overflowWrap: 'anywhere' }}>
        {value || '—'}
      </TechnicalText>
    </TechnicalContentRow>
  )
}

function TechnicalSection({
  title,
  description,
  icon,
  children,
}: {
  title: string
  description: string
  icon: ReactNode
  children: ReactNode
}) {
  return (
    // Sin card propia: las tres secciones comparten una sola card en la pestaña "Red e identidad".
    <Stack gap="md">
      <Group gap="sm" wrap="nowrap">
        <ThemeIcon variant="light" color="pine" radius="md" size={38}>
          {icon}
        </ThemeIcon>
        <div>
          <Text fw={650}>{title}</Text>
          <Text size="xs" c="dimmed">
            {description}
          </Text>
        </div>
      </Group>
      <Stack gap="sm">{children}</Stack>
    </Stack>
  )
}

const COVERAGE_LABELS = {
  complete: 'Complete',
  partial: 'Partial',
  not_attempted: 'No intentado',
  unknown: 'Desconocido',
} as const

function coverageColor(status: string | null | undefined): string {
  if (status === 'complete') return 'green'
  if (status === 'partial') return 'yellow'
  return 'gray'
}

function CoverageRow({ coverage }: { coverage: Asset['asset_coverage'] }) {
  const items = [
    ['Puertos', coverage?.port_scan],
    ['Servicios', coverage?.service_detection],
    ['Sistema operativo', coverage?.os_detection],
    ['Nombres', coverage?.name_resolution],
  ] as const

  return (
    <TechnicalContentRow label="Cobertura del escaneo">
      <Group gap={6} wrap="wrap">
        {items.map(([label, status]) => (
          <Badge key={label} variant="filled" color={coverageColor(status)} size="sm" tt="none">
            {label} · {COVERAGE_LABELS[status ?? 'unknown']}
          </Badge>
        ))}
      </Group>
    </TechnicalContentRow>
  )
}

function ObservedNamesRow({ names }: { names: Asset['names'] }) {
  return (
    <TechnicalContentRow label="Nombres observados">
      {(names ?? []).length > 0 ? (
        <Group gap={6} wrap="wrap">
          {(names ?? []).map((name, index) => (
            <Badge
              key={name.id ?? `${name.value}-${index}`}
              variant="outline"
              color="gray"
              tt="none"
            >
              {name.value} · {name.source.toUpperCase()}
            </Badge>
          ))}
        </Group>
      ) : (
        <Text size="sm" c="dimmed">
          No se observaron nombres
        </Text>
      )}
    </TechnicalContentRow>
  )
}

type Service = NonNullable<Asset['services']>[number]
type OsCandidate = NonNullable<Asset['os_candidates']>[number]

// Escala simple 0-10 (nmap "conf") -> semáforo de contraste ya usado en el resto de la UI
// (criticality/status badges): no hay ningún badge de confianza reusable en el repo (ver
// análisis previo), así que este es chico y local a esta vista.
function confidenceColor(confidence: number | null | undefined): string {
  if (confidence == null) return 'gray'
  if (confidence >= 7) return 'green'
  if (confidence >= 4) return 'yellow'
  return 'red'
}

function scriptsText(scripts: unknown): string | null {
  if (!scripts || typeof scripts !== 'object') return null
  const entries = Object.entries(scripts as Record<string, string>)
  if (entries.length === 0) return null
  return entries.map(([id, output]) => `${id}:\n${output}`).join('\n\n')
}

// Solo cuando hay más de un candidato — con uno solo es el mismo dato que ya muestra la fila
// "Operating system" de arriba, repetirlo no aporta nada.
function OsCandidatesRow({ candidates }: { candidates: Asset['os_candidates'] }) {
  const list = candidates ?? []
  if (list.length < 2) return null

  return (
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
      <Text size="sm" c="dimmed">
        Sistemas operativos posibles
      </Text>
      <List
        size="sm"
        spacing={2}
        style={{ flex: '1 1 220px', textAlign: 'right' }}
        listStyleType="none"
      >
        {list.map((candidate: OsCandidate, i: number) => (
          <List.Item key={candidate.id ?? i}>
            <TechnicalText>
              {candidate.name || 'Desconocido'} ({candidate.accuracy ?? 0}%)
            </TechnicalText>
          </List.Item>
        ))}
      </List>
    </Group>
  )
}

// nmap devuelve nombres de servicio en jerga cruda ("dhcpc"/"domain") — mapeo chico solo para
// lo que aparece en la práctica; lo desconocido cae al nombre crudo, no rompe nada.
const SERVICE_NAME_LABEL: Record<string, string> = {
  domain: 'DNS',
  dhcps: 'DHCP (servidor)',
  dhcpc: 'DHCP (cliente)',
  ntp: 'NTP',
  http: 'HTTP',
  https: 'HTTPS',
  ssh: 'SSH',
}

// nmap reporta "nginx" en minúscula (no es un acrónimo con casing propio como DNS/NTP) — se
// corrige puntual en vez de un toUpperCase() global, que rompía el casing ya prolijo del resto
// (product strings como "GoAhead WebServer" o los labels de SERVICE_NAME_LABEL de arriba).
function fixKnownCasing(text: string): string {
  return text.replace(/nginx/gi, 'NGINX')
}

function serviceDescription(service: Service): string {
  if (service.product) return fixKnownCasing(service.product)
  if (service.name) return SERVICE_NAME_LABEL[service.name.toLowerCase()] ?? service.name
  return 'Servicio desconocido'
}

// `services` contiene observaciones de Nmap, incluidas las ambiguas o filtradas; solo `open`
// participa como señal positiva en la inferencia. Tabla completa en la pestaña "Puertos".
function ServicesTable({ services }: { services: Asset['services'] }) {
  const list = services ?? []
  if (list.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        No se observaron puertos.
      </Text>
    )
  }
  return (
    <Table.ScrollContainer minWidth={860}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Puerto</Table.Th>
            <Table.Th>Protocolo</Table.Th>
            <Table.Th>Estado</Table.Th>
            <Table.Th>Servicio</Table.Th>
            <Table.Th>Versión</Table.Th>
            <Table.Th>Detección</Table.Th>
            <Table.Th>Confianza</Table.Th>
            <Table.Th>Scripts</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {list.map((service, i) => {
            const scripts = scriptsText(service.scripts)
            return (
              <Table.Tr key={service.id ?? i}>
                <Table.Td>
                  <TechnicalText>{service.port ?? '—'}</TechnicalText>
                </Table.Td>
                <Table.Td>{service.protocol ? service.protocol.toUpperCase() : '—'}</Table.Td>
                <Table.Td>{service.state ?? 'unknown'}</Table.Td>
                <Table.Td>{serviceDescription(service)}</Table.Td>
                <Table.Td>{service.version || '—'}</Table.Td>
                <Table.Td>
                  <Group gap={4} wrap="nowrap">
                    <Badge
                      variant={service.detection_method === 'probed' ? 'filled' : 'outline'}
                      color="pine"
                      size="sm"
                    >
                      {service.detection_method || 'table'}
                    </Badge>
                    {service.tunnel === 'ssl' && (
                      <Tooltip label="Funciona mediante un túnel cifrado (SSL/TLS)">
                        <Lock size={14} strokeWidth={1.5} />
                      </Tooltip>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Badge variant="filled" color={confidenceColor(service.confidence)} size="sm">
                    {service.confidence ?? 0}/10
                  </Badge>
                </Table.Td>
                <Table.Td>
                  {scripts ? (
                    <Spoiler maxHeight={0} showLabel="Ver" hideLabel="Ocultar">
                      <TechnicalText style={{ whiteSpace: 'pre-wrap' }}>{scripts}</TechnicalText>
                    </Spoiler>
                  ) : (
                    '—'
                  )}
                </Table.Td>
              </Table.Tr>
            )
          })}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  )
}

// El bloque técnico (ip..services) SIEMPRE se renderiza como texto, nunca en un <input> editable
// (RF-55) — aunque el servidor ya lo rechace (technicalFieldAccess), la UI no debe prometer una
// edición que no existe.
const ASSET_TABS = ['datos', 'red'] as const

export function AssetDetailView({
  asset,
  asOrganization,
  backHref,
}: {
  asset: Asset
  asOrganization?: string
  backHref: string
}) {
  const { data: members } = useOrgMembers(asOrganization)
  const assetOfficeId =
    typeof asset.office === 'string' ? asset.office : asset.office ? String(asset.office.id) : ''
  const eligibleOwnerMembers = assetOfficeId
    ? (members ?? []).filter(member => memberCoversOffice(member, assetOfficeId))
    : []
  const updateAsset = useUpdateAsset(asset.id)
  const unidentifyAsset = useUnidentifyAsset()
  const markViewed = useMarkAssetViewed(asset.id)
  const markChangesViewed = useMarkAssetChangesViewed(asset.id)
  const [identificationOpen, setIdentificationOpen] = useState(false)
  // Pestaña activa en la URL: "atrás" del navegador y los links compartidos la conservan.
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const tab = ASSET_TABS.find(value => value === searchParams.get('tab')) ?? ASSET_TABS[0]
  const changeTab = (value: string | null) => {
    const params = new URLSearchParams(searchParams.toString())
    if (!value || value === ASSET_TABS[0]) params.delete('tab')
    else params.set('tab', value)
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }
  const [unidentifyConfirmOpen, setUnidentifyConfirmOpen] = useState(false)

  // Ref, no un simple `if` en el render: evita reintentar en cada re-render mientras la mutation
  // está en vuelo (React StrictMode/HMR puede montar el efecto dos veces en dev) — el guard real
  // sigue siendo `first_viewed_at` en el servidor, esto solo evita spamear el PATCH.
  const hasTriedMarkViewed = useRef(false)
  useEffect(() => {
    if (asset.first_viewed_at == null && !hasTriedMarkViewed.current) {
      hasTriedMarkViewed.current = true
      markViewed.mutate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, asset.first_viewed_at])

  // Guard separado del de arriba: "Changed" no es sticky (a diferencia de "New"), así que este
  // efecto se rearma cada vez que un re-scan lo vuelve a prender, no solo la primera vez —
  // por eso el guard trackea el valor puntual ya procesado, no un boolean "ya intentado".
  const lastMarkedChangedAt = useRef<string | null>(null)
  useEffect(() => {
    if (
      asset.technical_changed_at != null &&
      lastMarkedChangedAt.current !== asset.technical_changed_at
    ) {
      lastMarkedChangedAt.current = asset.technical_changed_at
      markChangesViewed.mutate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, asset.technical_changed_at])

  const {
    control,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { isDirty, dirtyFields, errors },
  } = useForm<AssetBusinessFields>({
    mode: 'onChange',
    resolver: zodResolver(createAssetBusinessFieldsSchema(asset)),
    defaultValues: {
      authorization_status:
        asset.authorization_status === 'unauthorized' ? 'unauthorized' : 'authorized',
      alias: asset.alias ?? null,
      criticality: asset.criticality ?? null,
      owner: typeof asset.owner === 'string' ? asset.owner : (asset.owner?.id ?? null),
      location: asset.location ?? null,
      status: asset.status ?? 'active',
      assessment_scope: asset.assessment_scope ?? 'included',
      assessment_exclusion_reason: asset.assessment_exclusion_reason ?? null,
      assessment_exclusion_note: asset.assessment_exclusion_note ?? null,
      assessment_excluded_until: asset.assessment_excluded_until ?? null,
    },
  })
  const authorizationStatus = watch('authorization_status')
  const assessmentScope = watch('assessment_scope')
  const exclusionReason = watch('assessment_exclusion_reason')
  const [confirmUnauthorizedExclusion, setConfirmUnauthorizedExclusion] = useState(false)
  const warnedUnauthorizedExclusion = useRef(
    asset.authorization_status === 'unauthorized' && asset.assessment_scope === 'excluded'
  )
  useEffect(() => {
    if (authorizationStatus === 'unauthorized' && assessmentScope === 'excluded') {
      if (!warnedUnauthorizedExclusion.current) {
        warnedUnauthorizedExclusion.current = true
        setConfirmUnauthorizedExclusion(true)
      }
    } else {
      warnedUnauthorizedExclusion.current = false
    }
  }, [authorizationStatus, assessmentScope])

  // `defaultValues` se fija una sola vez al montar y no se resincroniza sola si `asset` cambia
  // después (ej. el modal de identificación guarda, o llega un re-scan mientras la página está
  // abierta). Resincronizamos a mano, pero solo cuando el usuario no tiene ediciones sin guardar
  // (`!isDirty`) para no pisar un cambio en progreso.
  useEffect(() => {
    if (isDirty) return
    reset({
      authorization_status:
        asset.authorization_status === 'unauthorized' ? 'unauthorized' : 'authorized',
      alias: asset.alias ?? null,
      criticality: asset.criticality ?? null,
      owner: typeof asset.owner === 'string' ? asset.owner : (asset.owner?.id ?? null),
      location: asset.location ?? null,
      status: asset.status ?? 'active',
      assessment_scope: asset.assessment_scope ?? 'included',
      assessment_exclusion_reason: asset.assessment_exclusion_reason ?? null,
      assessment_exclusion_note: asset.assessment_exclusion_note ?? null,
      assessment_excluded_until: asset.assessment_excluded_until ?? null,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    asset.alias,
    asset.authorization_status,
    asset.criticality,
    asset.owner,
    asset.location,
    asset.status,
    asset.assessment_scope,
    asset.assessment_exclusion_reason,
    asset.assessment_exclusion_note,
    asset.assessment_excluded_until,
  ])

  // Solo los campos que el usuario tocó, nunca el objeto completo: mandar todo el formulario
  // reenviaría un `status` (u otro campo de negocio) desactualizado y pisaría en silencio un
  // cambio hecho por otro lado (bug reportado: un asset retirado volvía a "active" al guardar
  // un edit no relacionado).
  const onSubmit = handleSubmit(data => {
    const dirtyKeys = Object.keys(dirtyFields) as Array<keyof AssetBusinessFields>
    if (dirtyKeys.length === 0) return
    const changed = Object.fromEntries(
      dirtyKeys.map(key => [key, data[key]])
    ) as Partial<AssetBusinessFields>
    updateAsset.mutate(changed, { onSuccess: () => reset(data) })
  })

  return (
    <Stack gap="lg">
      <InventoryIncidentsPanel asOrganization={asOrganization} assetId={asset.id} />
      <PageHeader
        // Mismo nombre que la celda "Equipo" del inventario: alias confirmado, hostname o IP.
        title={
          (asset.identification_status === 'confirmed' && asset.alias) ||
          asset.hostname ||
          asset.ip ||
          asset.asset_id
        }
        badge={<IdentificationBadge status={asset.identification_status} />}
        // Lo que permite reconocer el equipo sin cambiar de pestaña.
        description={[
          asset.ip,
          asset.mac,
          asset.vendor,
          asset.last_seen ? `visto ${formatRelativeDays(asset.last_seen)}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        rightSection={
          <Group gap="sm" wrap="wrap">
            {asset.status !== 'retired' && !asset.deleted_at && (
              <CreateRelatedTaskButton
                reference={{ relationTo: 'assets', value: String(asset.id) }}
                asOrganization={asOrganization}
              />
            )}
            {asset.identification_status !== 'confirmed' ? (
              <Button
                variant="filled"
                color="pine"
                leftSection={<BadgeCheck size={16} strokeWidth={1.5} />}
                onClick={() => setIdentificationOpen(true)}
                w={{ base: '100%', sm: 'auto' }}
              >
                Identificar activo
              </Button>
            ) : (
              <Button
                variant="subtle"
                color="red"
                leftSection={<Undo2 size={16} strokeWidth={1.5} />}
                onClick={() => setUnidentifyConfirmOpen(true)}
                w={{ base: '100%', sm: 'auto' }}
              >
                Quitar identificación
              </Button>
            )}
          </Group>
        }
      />

      <AssetIdentificationModal
        asset={asset}
        members={eligibleOwnerMembers}
        opened={identificationOpen}
        onClose={() => setIdentificationOpen(false)}
      />

      <Modal
        opened={unidentifyConfirmOpen}
        onClose={() => setUnidentifyConfirmOpen(false)}
        title="Quitar identificación"
        centered
      >
        <ModalLayout
          gap="md"
          footer={
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setUnidentifyConfirmOpen(false)}>
                Cancelar
              </Button>
              <Button
                color="red"
                loading={unidentifyAsset.isPending}
                onClick={() =>
                  unidentifyAsset.mutate(
                    { id: asset.id },
                    { onSuccess: () => setUnidentifyConfirmOpen(false) }
                  )
                }
              >
                Quitar identificación
              </Button>
            </Group>
          }
        >
          <Text size="sm">
            Este activo volverá a estar &quot;no identificado&quot;. El responsable, la criticidad,
            el alias y la ubicación quedarán guardados para completar el formulario si vuelves a
            identificarlo, pero dejarán de contar en el índice de deficiencias hasta entonces.
          </Text>
        </ModalLayout>
      </Modal>

      <Tabs value={tab} onChange={changeTab}>
        <Tabs.List>
          <Tabs.Tab value="datos" leftSection={<Briefcase size={16} strokeWidth={1.5} />}>
            Datos y revisión
          </Tabs.Tab>
          <Tabs.Tab value="red" leftSection={<Network size={16} strokeWidth={1.5} />}>
            Red y puertos
          </Tabs.Tab>
        </Tabs.List>

        {/* Primera pestaña: lo que el usuario viene a hacer, en orden: entender qué es el equipo
            (ayuda de identificación, en lenguaje simple), responder su revisión y completar sus
            datos. El detalle técnico completo queda en "Red y puertos". */}
        <Tabs.Panel value="datos" pt="md">
          <Stack gap="md">
            <IdentificationHelpCard asset={asset} />
            <AssetSecurityReviewCard
              assetId={String(asset.id)}
              asOrganization={asOrganization}
              excluded={
                asset.assessment_scope === 'excluded' &&
                (!asset.assessment_excluded_until ||
                  Date.parse(asset.assessment_excluded_until) > Date.now())
              }
            />

            {asset.identification_status !== 'confirmed' && (
              <Alert color="yellow" variant="light">
                Este activo aún no fue identificado. Confírmalo como identificado para editar sus
                datos de negocio.
              </Alert>
            )}

            {/* noValidate: same reason as modules/non-network-assets/components/NonNetworkAssetForm.tsx
          — native browser validation on a required <input> stops at the first invalid field
          and never lets RHF+Zod show every field's error at once. Applied here too even though
          no field is required today, so the pattern stays consistent the day one becomes. */}
            <form onSubmit={onSubmit} noValidate>
              <Stack gap="md">
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                  <Controller
                    name="authorization_status"
                    control={control}
                    render={({ field }) => (
                      <Select
                        label="Estado de autorización"
                        data={[
                          { value: 'authorized', label: 'Autorizado' },
                          { value: 'unauthorized', label: 'No autorizado' },
                        ]}
                        disabled={asset.identification_status !== 'confirmed'}
                        value={field.value}
                        onChange={value => field.onChange(value ?? 'unauthorized')}
                        error={errors.authorization_status?.message}
                      />
                    )}
                  />
                  <Controller
                    name="alias"
                    control={control}
                    render={({ field }) => (
                      <TextInput
                        label="Alias"
                        maxLength={120}
                        disabled={asset.identification_status !== 'confirmed'}
                        // El slice es la barrera real: `maxLength` nativo ya bloquea el tipeo pero no
                        // un paste que lo supere en algunos navegadores/versiones — sin esto, un paste
                        // largo se guardaría completo en el estado de RHF aunque el input se vea corto.
                        value={field.value ?? ''}
                        onChange={e => field.onChange(e.currentTarget.value.slice(0, 120))}
                        error={errors.alias?.message}
                      />
                    )}
                  />
                  <Controller
                    name="criticality"
                    control={control}
                    render={({ field }) => (
                      <Select
                        label="Criticidad"
                        data={[
                          { value: UNKNOWN_IDENTIFICATION_VALUE, label: 'Aún no evaluado' },
                          ...CRITICALITY_OPTIONS,
                        ]}
                        disabled={
                          asset.identification_status !== 'confirmed' ||
                          authorizationStatus !== 'authorized'
                        }
                        value={field.value ?? UNKNOWN_IDENTIFICATION_VALUE}
                        onChange={value =>
                          field.onChange(value === UNKNOWN_IDENTIFICATION_VALUE ? null : value)
                        }
                        error={errors.criticality?.message}
                      />
                    )}
                  />
                  <Controller
                    name="owner"
                    control={control}
                    render={({ field }) => (
                      <MemberSelect
                        label="Responsable"
                        members={eligibleOwnerMembers}
                        emptyOption={{
                          value: UNKNOWN_IDENTIFICATION_VALUE,
                          label: 'Sin asignar o desconocido',
                        }}
                        disabled={
                          asset.identification_status !== 'confirmed' ||
                          authorizationStatus !== 'authorized'
                        }
                        value={field.value ?? UNKNOWN_IDENTIFICATION_VALUE}
                        onChange={value =>
                          field.onChange(value === UNKNOWN_IDENTIFICATION_VALUE ? null : value)
                        }
                        error={errors.owner?.message}
                      />
                    )}
                  />
                  <Controller
                    name="location"
                    control={control}
                    render={({ field }) => (
                      <TextInput
                        label="Ubicación"
                        maxLength={200}
                        disabled={asset.identification_status !== 'confirmed'}
                        value={field.value ?? ''}
                        onChange={e => field.onChange(e.currentTarget.value.slice(0, 200))}
                        error={errors.location?.message}
                      />
                    )}
                  />
                  <Controller
                    name="status"
                    control={control}
                    render={({ field }) => (
                      <Select
                        label="Estado"
                        disabled={asset.identification_status !== 'confirmed'}
                        // 'offline' nunca es una opción elegible a mano (RF-37); si el asset ya está
                        // offline se muestra deshabilitada para no ocultar el estado real.
                        data={
                          field.value === 'offline'
                            ? [
                                {
                                  value: 'offline',
                                  label: 'Sin conexión (automático)',
                                  disabled: true,
                                },
                                ...MANUAL_ASSET_STATUS_OPTIONS,
                              ]
                            : MANUAL_ASSET_STATUS_OPTIONS
                        }
                        value={field.value}
                        onChange={v => field.onChange(v ?? 'active')}
                        error={errors.status?.message}
                      />
                    )}
                  />
                </SimpleGrid>
                <Divider label="Alcance de la evaluación de seguridad" labelPosition="left" />
                <Box w={{ base: '100%', sm: '50%' }}>
                  <Controller
                    name="assessment_scope"
                    control={control}
                    render={({ field }) => (
                      <Select
                        label="Alcance de la evaluación de seguridad"
                        data={[
                          { value: 'included', label: 'Incluido' },
                          { value: 'excluded', label: 'Excluido' },
                        ]}
                        value={field.value}
                        error={errors.assessment_scope?.message}
                        onChange={value => {
                          if (value === 'excluded' && authorizationStatus === 'unauthorized') {
                            warnedUnauthorizedExclusion.current = true
                            setConfirmUnauthorizedExclusion(true)
                            return
                          }
                          field.onChange(value ?? 'included')
                        }}
                      />
                    )}
                  />
                </Box>
                <AssessmentScopeHint />
                <AssessmentExclusionFields
                  control={control}
                  errors={errors}
                  excluded={assessmentScope === 'excluded'}
                  noteRequired={exclusionReason === 'other'}
                />
                <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                  <BackButton
                    href={backHref}
                    label="Volver al inventario"
                    variant="subtle"
                    color="gray"
                    fullWidth={false}
                  />
                  <Button
                    type="submit"
                    loading={updateAsset.isPending}
                    // Validar al enviar muestra también los errores de campos no tocados.
                    // isValid bloqueaba el botón sin explicar qué impedía guardar.
                    disabled={!isDirty}
                    w={{ base: '100%', sm: 'auto' }}
                  >
                    Guardar cambios
                  </Button>
                </Group>
              </Stack>
            </form>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="red" pt="md">
          <Stack gap="md">
            <Card withBorder padding="lg">
              <Stack gap="lg">
                <TechnicalSection
                  title="Identidad"
                  description="Identificadores y nombres observados en la red"
                  icon={<Fingerprint size={20} strokeWidth={1.7} />}
                >
                  <TechnicalRow label="ID del activo" value={asset.asset_id} />
                  <TechnicalRow label="Nombre del host" value={asset.hostname} />
                  <ObservedNamesRow names={asset.names} />
                  <TechnicalRow label="Fabricante" value={asset.vendor} />
                  <TechnicalRow
                    label="Tipo de MAC"
                    value={asset.mac_metadata?.kind?.replaceAll('_', ' ')}
                  />
                </TechnicalSection>
                <Divider />
                <TechnicalSection
                  title="Posición en la red"
                  description="Direccionamiento, contexto de ruta y relación con el escáner"
                  icon={<Network size={20} strokeWidth={1.7} />}
                >
                  <TechnicalRow label="Dirección IP" value={asset.ip} />
                  <TechnicalRow label="Dirección MAC" value={asset.mac} />
                  <TechnicalRow label="Motivo de detección" value={asset.state_reason} />
                  <TechnicalRow label="IP de la puerta de enlace" value={asset.gateway_ip} />
                  <TechnicalRow label="MAC de la puerta de enlace" value={asset.gateway_mac} />
                  <TechnicalContentRow label="Host del escáner">
                    <StatusBadge
                      tone={
                        asset.is_scanner_host
                          ? 'info'
                          : asset.scanner_host_match === 'conflict'
                            ? 'danger'
                            : 'neutral'
                      }
                      label={
                        asset.is_scanner_host
                          ? `Detectado · ${asset.scanner_host_match ?? 'desconocido'}`
                          : asset.scanner_host_match === 'conflict'
                            ? 'Evidencia contradictoria'
                            : 'No detectado'
                      }
                    />
                  </TechnicalContentRow>
                </TechnicalSection>
                <Divider />
                <TechnicalSection
                  title="Observaciones del escaneo"
                  description="Qué pudo inspeccionar el último escaneo y qué tan completo es el resultado"
                  icon={<ScanSearch size={20} strokeWidth={1.7} />}
                >
                  <TechnicalRow
                    label="Sistema operativo"
                    value={
                      asset.os_status === 'indeterminate'
                        ? 'Indeterminado'
                        : asset.os?.name
                          ? `${asset.os.name}${asset.os.accuracy != null ? ` (${asset.os.accuracy}%)` : ''}`
                          : null
                    }
                  />
                  <OsCandidatesRow candidates={asset.os_candidates} />
                  <CoverageRow coverage={asset.asset_coverage} />
                  {(asset.scan_issues ?? []).length > 0 ? (
                    <Alert color="yellow" variant="light" title="Limitaciones del escaneo">
                      <Group gap={6} wrap="wrap">
                        {(asset.scan_issues ?? []).map((issue, index) => (
                          <Badge
                            key={issue.id ?? `${issue.stage}-${issue.code}-${index}`}
                            color="yellow"
                            tt="none"
                          >
                            {issue.stage} · {issue.code.replaceAll('_', ' ')}
                          </Badge>
                        ))}
                      </Group>
                    </Alert>
                  ) : (
                    <Text size="sm" c="dimmed">
                      No se informaron limitaciones del escaneo.
                    </Text>
                  )}
                  {scriptsText(asset.host_scripts) && (
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                      <Text size="sm" c="dimmed">
                        Scripts del host
                      </Text>
                      <Spoiler
                        maxHeight={0}
                        showLabel="Ver"
                        hideLabel="Ocultar"
                        style={{ flex: '1 1 220px', textAlign: 'right' }}
                      >
                        <TechnicalText style={{ whiteSpace: 'pre-wrap' }}>
                          {scriptsText(asset.host_scripts)}
                        </TechnicalText>
                      </Spoiler>
                    </Group>
                  )}
                  <TechnicalRow
                    label="Visto por última vez"
                    value={asset.last_seen ? formatDateTime(asset.last_seen) : null}
                  />
                </TechnicalSection>
              </Stack>
            </Card>
            <Card withBorder padding="lg">
              <Stack gap="sm">
                <Text fw={700}>Puertos y servicios ({asset.services?.length ?? 0})</Text>
                <ServicesTable services={asset.services} />
              </Stack>
            </Card>
          </Stack>
        </Tabs.Panel>
      </Tabs>
      <Modal
        opened={confirmUnauthorizedExclusion}
        onClose={() => setConfirmUnauthorizedExclusion(false)}
        title="¿Excluir un dispositivo no autorizado?"
        centered
      >
        <ModalLayout
          footer={
            <Group justify="flex-end">
              <Button
                variant="default"
                onClick={() => {
                  setValue('assessment_scope', 'included', { shouldDirty: true })
                  setConfirmUnauthorizedExclusion(false)
                }}
              >
                Mantener incluido
              </Button>
              <Button
                color="orange"
                onClick={() => {
                  warnedUnauthorizedExclusion.current = true
                  setValue('assessment_scope', 'excluded', { shouldDirty: true })
                  setConfirmUnauthorizedExclusion(false)
                }}
              >
                Excluir de todos modos
              </Button>
            </Group>
          }
        >
          <Alert color="orange">
            SIAM recomienda mantener dentro del alcance los dispositivos no autorizados porque
            representan un hallazgo de seguridad. Aun así, puedes excluir este dispositivo si esa es
            la decisión de tu organización.
          </Alert>
        </ModalLayout>
      </Modal>
    </Stack>
  )
}
