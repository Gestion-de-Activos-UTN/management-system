import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { RISK_CONTROLS_V2 } from '@/domain/risk/catalog-v2'
import {
  GROUNDING_OUTPUT,
  GROUNDING_SOURCE_DIR,
  buildGroundingModule,
} from '@/scripts/generate-grounding'
import { GROUNDING_COMMON, groundingForControl } from './grounding.generated'

test('grounding: cada control del catálogo tiene ficha y van las convenciones comunes', () => {
  for (const control of RISK_CONTROLS_V2)
    assert.ok(groundingForControl(control.key), `${control.key} sin ficha`)
  assert.match(GROUNDING_COMMON, /## 7\. Convenciones comunes/)
  assert.doesNotMatch(GROUNDING_COMMON, /ImplementaciónPráctica/)
})

test(
  'grounding: el módulo generado está al día con documentation/grounding-md',
  {
    // The container only has management-system/: the check runs where the docs are.
    skip: !existsSync(GROUNDING_SOURCE_DIR),
  },
  () => {
    assert.equal(
      readFileSync(GROUNDING_OUTPUT, 'utf8'),
      buildGroundingModule(),
      'Grounding desactualizado: corre `pnpm generate:grounding`.'
    )
  }
)
