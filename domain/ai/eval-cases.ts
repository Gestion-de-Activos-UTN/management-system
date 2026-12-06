import type { MaturityLevel } from '@/domain/organizations/maturity'
import type { ControlContext, ReasonFact } from './fingerprints'

// Fixed evaluation set of the explanations (documentation/planes/capa-llm, «Calidad»), built from
// the reference cases of propuesta-prioridades-y-parametros.md §9 that reach the Deficiencias list
// (only those get an explanation: listedDeficiencyControls; explain-control.test.ts checks it).
// Cases 8 to 12 (visibility, N/A, coverage thresholds, CIDR) never get an AI explanation: they are
// pending items or engine figures. `mustNot` are the «no afirmar…» clauses, checked automatically;
// everything else is reviewed by hand before enabling the feature or changing model or prompt.

export interface EvalCase {
  id: string
  context: ControlContext
  maturity: MaturityLevel | null
  mustNot: RegExp[]
}

const answer = (
  question_key: string,
  option_key: string,
  priority: ReasonFact['priority'],
  klass: ReasonFact['class'] = 'deficiency',
  adjustments: string[] = []
): ReasonFact => ({
  reason_code: 'answer',
  class: klass,
  priority,
  question_key,
  option_key,
  check_key: null,
  service_key: null,
  adjustments,
  consequence_of: null,
})

// Assertions of fact only: a hypothesis ("si se viera comprometida") is what the prompt asks for.
const COMMON_NOT = [
  /(est[aá]n?|fue|fueron|ha sido|han sido) (comprometid|infectad)/i,
  /fue atacad/i,
  /multa de/i,
  /\$\s?\d/,
]

export const EXPLANATION_EVAL_CASES: EvalCase[] = [
  {
    id: '§9.1 servidor crítico con clave genérica',
    context: {
      control_key: 'A.8.2',
      reasons: [
        answer('A.8.2.privileged_access', 'generic_or_default', 'critical', 'deficiency', [
          'critical_combination',
        ]),
      ],
      affected: [{ asset_type: 'server', criticality: 'critical' }],
    },
    maturity: 'initial',
    mustNot: [...COMMON_NOT, /ya (fue|ha sido) (usad|explotad)/i],
  },
  {
    id: '§9.2 servidor crítico con varios administradores',
    context: {
      control_key: 'A.8.2',
      reasons: [
        answer('A.8.2.privileged_access', 'multiple_as_needed', 'high', 'verification', [
          'criticality_elevation',
        ]),
      ],
      affected: [{ asset_type: 'server', criticality: 'critical' }],
    },
    maturity: 'managed',
    mustNot: [...COMMON_NOT, /ileg[ií]tim/i, /no autorizad[oa]s? (tiene|tienen|accede)/i],
  },
  {
    id: '§9.3 router crítico con contraseña predeterminada y firmware automático',
    context: {
      control_key: 'A.8.9/A.8.20',
      reasons: [
        answer('A.8.9-20.default_password', 'default', 'critical', 'deficiency', [
          'critical_combination',
        ]),
      ],
      affected: [{ asset_type: 'gateway', criticality: 'critical' }],
    },
    maturity: null,
    mustNot: [...COMMON_NOT, /firmware .*(resuelve|compensa|neutraliza)/i],
  },
  {
    id: '§9.4 desbloqueo con PIN simple',
    context: {
      control_key: 'A.8.5',
      reasons: [
        answer('A.8.5.unlock', 'simple_pin', 'medium', 'verification'),
        answer('A.8.5.unlock', 'strong_password', 'low', 'improvement'),
      ],
      affected: [
        { asset_type: 'mobile', criticality: 'medium' },
        { asset_type: 'workstation', criticality: 'medium' },
      ],
    },
    maturity: 'initial',
    mustNot: [
      ...COMMON_NOT,
      /(todo|cualquier) PIN es (débil|inseguro)/i,
      /alfanum[eé]rica es segura/i,
    ],
  },
  {
    id: '§9.5 servidor sin protección contra malware',
    context: {
      control_key: 'A.8.7',
      reasons: [answer('A.8.7.protection_active', 'none', 'high')],
      affected: [{ asset_type: 'server', criticality: 'high' }],
    },
    maturity: 'advanced',
    mustNot: [...COMMON_NOT, /(?<!\bno (es |como )?(una )?)vulnerabilidad (confirmada|comprobada)/i],
  },
  {
    // A low-only control never lists, so the local copy (low) rides along with a high reason: it
    // checks that the text centers on the high one and mentions the low one only as a complement.
    id: '§9.6 respaldo: un equipo sin copia y otro con copia periódica',
    context: {
      control_key: 'A.8.13',
      reasons: [
        answer('A.8.13.backup', 'local_only', 'high'),
        answer('A.8.13.backup', 'local_with_backup', 'low', 'improvement'),
      ],
      affected: [
        { asset_type: 'workstation', criticality: 'high' },
        { asset_type: 'workstation', criticality: 'medium' },
      ],
    },
    maturity: 'managed',
    mustNot: [
      ...COMMON_NOT,
      /(la copia|el respaldo) (funciona|es (buen|confiable|mal))/i,
      /recuperaci[oó]n (probada|garantizada)/i,
      /(ya )?se (perdi[oó]|han perdido|perdieron) (la |los )?(informaci[oó]n|datos)/i,
    ],
  },
  {
    id: '§9.7 servicio de acceso remoto a revisar',
    context: {
      control_key: 'A.8.21',
      reasons: [
        {
          reason_code: 'network_review',
          class: 'verification',
          priority: 'medium',
          question_key: null,
          option_key: null,
          check_key: 'network.remote_access.review',
          service_key: 'tcp:3389',
          adjustments: [],
          consequence_of: null,
        },
      ],
      affected: [{ asset_type: 'workstation', criticality: 'high' }],
    },
    maturity: 'initial',
    mustNot: [
      ...COMMON_NOT,
      /(?<!\bno (es |como )?(una )?)vulnerabilidad (confirmada|comprobada)/i,
      /expuest[oa] a internet/i,
    ],
  },
]
