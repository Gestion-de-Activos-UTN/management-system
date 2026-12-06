'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Anchor, Badge, Box, Button, Card, Divider, Group, List, Stack, Text } from '@mantine/core'
import { CRITICALITY_LABEL } from '@/lib/enum-labels'
import type { Criticality } from '@/domain/risk/constants'
import { portalHref } from '@/lib/portal-href'
import { PRIORITY_RANK } from '@/domain/risk/priority'
import { riskAssetPath } from '@/modules/assets/asset-path'
import {
  ADJUSTMENT_LABEL,
  REASON_CLASS_LABEL,
  itemAction,
  questionOfReasonKey,
  questionPrompt,
  reasonDisplay,
} from '../risk-labels'
import type { DeficiencyItemDTO, PendingItemDTO, ReasonDTO, Subject } from '../service'
import { PriorityBadge } from './PriorityBadge'

type Item = DeficiencyItemDTO | PendingItemDTO

/** Lines shown before «Ver N más»: the rest open in place. */
export const VISIBLE_ITEMS = 5

/** Assets of a shared declaration shown before «Ver los N». */
export const VISIBLE_REACHED = 8

// One color per criticality level, so a glance at the chips says how critical the reach is.
const CRITICALITY_COLOR: Record<Criticality, string> = {
  critical: 'red',
  high: 'orange',
  medium: 'yellow',
  low: 'gray',
  unknown: 'gray',
}

const criticalityText = (criticality: Criticality) =>
  criticality === 'unknown'
    ? 'sin definir'
    : (CRITICALITY_LABEL[criticality] ?? criticality).toLowerCase()

/** «Servidor-01» or «Organización: Acme»; the assets a declaration reaches go below it. */
export function subjectText(subject: Subject): string {
  if (subject.kind === 'asset') return subject.asset_label
  return `${subject.kind === 'office' ? 'Oficina' : 'Organización'}: ${subject.label}`
}

/** Every asset a shared declaration reaches, most critical first, each linking to its detail. */
function ReachedAssets({
  assets,
  asOrganization,
}: {
  assets: Extract<Subject, { assets: unknown }>['assets']
  asOrganization?: string
}) {
  const [showAll, setShowAll] = useState(false)
  if (!assets.length) return null
  const visible = showAll ? assets : assets.slice(0, VISIBLE_REACHED)
  return (
    <Stack gap={6}>
      <Text size="xs" c="dimmed">
        Alcanza {assets.length} {assets.length === 1 ? 'equipo' : 'equipos'}:
      </Text>
      <Group gap={6}>
        {visible.map(asset => {
          const path = riskAssetPath(asset.asset_key)
          const label = `${asset.asset_label} · ${criticalityText(asset.criticality)}`
          const dot = (
            <Box
              w={8}
              h={8}
              bg={`${CRITICALITY_COLOR[asset.criticality]}.6`}
              style={{ borderRadius: '50%' }}
              aria-hidden
            />
          )
          const chip = {
            variant: 'light',
            color: 'gray',
            tt: 'none',
            fw: 500,
            leftSection: dot,
          } as const
          return path ? (
            <Badge
              key={asset.asset_key}
              {...chip}
              component={Link}
              href={portalHref(path, asOrganization)}
              style={{ cursor: 'pointer' }}
            >
              {label}
            </Badge>
          ) : (
            <Badge key={asset.asset_key} {...chip}>
              {label}
            </Badge>
          )
        })}
        {visible.length < assets.length && (
          <Button variant="subtle" size="compact-xs" onClick={() => setShowAll(true)}>
            Ver los {assets.length}
          </Button>
        )}
      </Group>
    </Stack>
  )
}

/**
 * One reason: for an answer, the question and «Respondiste: X» under it. A subordinate reason
 * (force_zero, §5.6) is context of its cause and never presented as another deficiency.
 */
function ReasonLine({
  reason,
  subordinates = [],
  itemPriority,
}: {
  reason: ReasonDTO
  subordinates?: ReasonDTO[]
  itemPriority?: ReasonDTO['priority']
}) {
  const { title, detail } = reasonDisplay(reason)
  // The item already shows its priority and «deficiency» is the norm here: show only what differs.
  const badge = reason.priority && itemPriority && reason.priority !== itemPriority
  const kind = reason.list === 'deficiency' && reason.class !== 'deficiency'
  return (
    <List.Item>
      <Stack gap={2}>
        {reason.subordinate_to && (
          <Text size="xs" c="dimmed">
            Consecuencia de: {questionPrompt(questionOfReasonKey(reason.subordinate_to))}
          </Text>
        )}
        {(badge || kind) && !reason.subordinate_to && (
          <Group gap={6} wrap="wrap">
            {badge && <PriorityBadge priority={reason.priority!} size="xs" />}
            {kind && (
              <Text size="xs" c="dimmed">
                {REASON_CLASS_LABEL[reason.class]}
              </Text>
            )}
          </Group>
        )}
        <Text size="sm">{title}</Text>
        {detail && (
          <Text size="xs" c="dimmed">
            {detail}
          </Text>
        )}
        {reason.adjustments.map(adjustment => (
          <Text key={adjustment} size="xs" fs="italic">
            {ADJUSTMENT_LABEL[adjustment] ?? adjustment}
          </Text>
        ))}
        {subordinates.length > 0 && (
          <List spacing={4} listStyleType="none" withPadding>
            {subordinates.map(sub => (
              <ReasonLine key={sub.key} reason={sub} itemPriority={itemPriority} />
            ))}
          </List>
        )}
      </Stack>
    </List.Item>
  )
}

function ItemReasons({ item }: { item: Item }) {
  if (!('priority' in item))
    return (
      <List spacing={6} listStyleType="none">
        {item.reasons.map(reason => (
          <ReasonLine key={reason.key} reason={reason} />
        ))}
      </List>
    )
  // Its pending reasons are listed under «Falta información» of the same control.
  const deficiency = item.reasons.filter(reason => reason.list === 'deficiency')
  const keys = new Set(deficiency.map(reason => reason.key))
  // A subordinate reason shows under its cause; if the cause is missing it stays visible on its own.
  const main = deficiency
    .filter(reason => !reason.subordinate_to || !keys.has(reason.subordinate_to))
    .sort((a, b) => PRIORITY_RANK[b.priority ?? 'low'] - PRIORITY_RANK[a.priority ?? 'low'])
  return (
    <List spacing={6} listStyleType="none">
      {main.map(reason => (
        <ReasonLine
          key={reason.key}
          reason={reason}
          subordinates={deficiency.filter(sub => sub.subordinate_to === reason.key)}
          itemPriority={item.priority}
        />
      ))}
    </List>
  )
}

function ItemLinks({ item, asOrganization }: { item: Item; asOrganization?: string }) {
  const action = itemAction(item, asOrganization)
  const assetPath = item.subject.kind === 'asset' ? riskAssetPath(item.subject.asset_key) : null
  const assetHref = assetPath ? portalHref(assetPath, asOrganization) : null
  if (!action && !assetHref) return null
  return (
    <Group gap="md" wrap="nowrap" style={{ flexShrink: 0 }}>
      {action && (
        <Anchor component={Link} href={action.href} size="sm" fw={600}>
          {action.label}
        </Anchor>
      )}
      {assetHref && assetHref !== action?.href && (
        <Anchor component={Link} href={assetHref} size="sm">
          Ver equipo
        </Anchor>
      )}
    </Group>
  )
}

/** Each subject once, with all its reasons in view: nothing to open. */
export function RiskItemLines({
  items,
  asOrganization,
}: {
  items: Item[]
  asOrganization?: string
}) {
  const [showAll, setShowAll] = useState(false)
  const visible = showAll ? items : items.slice(0, VISIBLE_ITEMS)
  const hidden = items.length - visible.length
  return (
    <Stack gap="sm">
      {visible.map((item, index) => (
        <Stack key={item.key} gap="xs">
          {index > 0 && <Divider />}
          <Group justify="space-between" align="flex-start" gap="md">
            <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
              {'priority' in item && <PriorityBadge priority={item.priority} size="sm" />}
              <Text size="sm" fw={600}>
                {subjectText(item.subject)}
                {item.subject.kind === 'asset' && (
                  <Text span size="xs" c="dimmed" fw={400}>
                    {' '}
                    · Criticidad {criticalityText(item.subject.criticality)}
                  </Text>
                )}
              </Text>
            </Group>
            <ItemLinks item={item} asOrganization={asOrganization} />
          </Group>
          <ItemReasons item={item} />
          {item.subject.kind !== 'asset' && (
            <ReachedAssets assets={item.subject.assets} asOrganization={asOrganization} />
          )}
        </Stack>
      ))}
      {hidden > 0 && (
        <Button variant="subtle" size="xs" onClick={() => setShowAll(true)} w="fit-content">
          Ver {hidden} más
        </Button>
      )}
    </Stack>
  )
}

type SurveyGroup = { key: string; subject: Subject; items: PendingItemDTO[] }

/**
 * One group per subject, in server order: an asset usually misses several things at once
 * (classification and identification are different controls, so different items).
 */
export function groupBySubject(items: readonly PendingItemDTO[]): SurveyGroup[] {
  const groups = new Map<string, SurveyGroup>()
  for (const item of items) {
    // The item key starts with its subject key (`asset:…|A.5.12`), as built by buildRiskLists.
    const key = item.key.split('|')[0]
    const group = groups.get(key)
    if (group) group.items.push(item)
    else groups.set(key, { key, subject: item.subject, items: [item] })
  }
  return [...groups.values()]
}

/** The group's links once each: its items usually lead to the same asset. */
function SurveyLinks({ group, asOrganization }: { group: SurveyGroup; asOrganization?: string }) {
  const links = new Map<string, string>()
  for (const item of group.items) {
    const action = itemAction(item, asOrganization)
    if (action && !links.has(action.href)) links.set(action.href, action.label)
  }
  const assetPath = group.subject.kind === 'asset' ? riskAssetPath(group.subject.asset_key) : null
  if (!links.size && assetPath) links.set(portalHref(assetPath, asOrganization), 'Ver equipo')
  if (!links.size) return null
  return (
    <Group gap="md" wrap="nowrap" style={{ flexShrink: 0 }}>
      {[...links].map(([href, label]) => (
        <Anchor key={href} component={Link} href={href} size="sm" fw={600}>
          {label}
        </Anchor>
      ))}
    </Group>
  )
}

/** Survey pendings (A.5.12, A.5.9, A.8.16): a prerequisite of the controls, not part of one. */
export function SurveyPending({
  items,
  asOrganization,
}: {
  items: PendingItemDTO[]
  asOrganization?: string
}) {
  const [showAll, setShowAll] = useState(false)
  if (!items.length) return null
  const groups = groupBySubject(items)
  const visible = showAll ? groups : groups.slice(0, VISIBLE_ITEMS)
  const hidden = groups.length - visible.length
  return (
    <Card withBorder radius="lg" p="lg">
      <Text fw={750}>Completa el relevamiento</Text>
      <Text size="sm" c="dimmed" mb="md">
        Hasta completarlo, algunos controles no se pueden evaluar.
      </Text>
      <Stack gap="sm">
        {visible.map((group, index) => (
          <Stack key={group.key} gap={6}>
            {index > 0 && <Divider />}
            <Group justify="space-between" align="flex-start" gap="md" wrap="nowrap">
              {/* No criticality here: defining it is often the very thing pending. */}
              <Text size="sm" fw={600} style={{ minWidth: 0 }}>
                {subjectText(group.subject)}
              </Text>
              <SurveyLinks group={group} asOrganization={asOrganization} />
            </Group>
            <List spacing={4} size="sm" listStyleType="disc" withPadding>
              {group.items
                .flatMap(item => item.reasons)
                .map(reason => (
                  <ReasonLine key={reason.key} reason={reason} />
                ))}
            </List>
            {group.subject.kind !== 'asset' && (
              <ReachedAssets assets={group.subject.assets} asOrganization={asOrganization} />
            )}
          </Stack>
        ))}
        {hidden > 0 && (
          <Button variant="subtle" size="xs" onClick={() => setShowAll(true)} w="fit-content">
            Ver {hidden} más
          </Button>
        )}
      </Stack>
    </Card>
  )
}
