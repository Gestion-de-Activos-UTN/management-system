# Capa LLM (OpenRouter)

Implementa [`documentation/planes/capa-llm`](../../documentation/planes/capa-llm/README.md). La IA
tiene dos usos y en ninguno decide: **explica** las deficiencias de cada control y **sugiere** el
tipo de un activo de red. El índice, las prioridades y la cobertura los calcula el motor, y el tipo
de un activo lo confirma siempre una persona. Si la IA está apagada o falla, SIAM muestra su texto
determinístico y su heurística.

## 1. Capas y archivos

| Archivo | Rol |
|---|---|
| `domain/ai/config.ts` | Variables de entorno. Cada uso queda apagado mientras no tenga modelo. |
| `domain/ai/openrouter.ts` | `chatJson`: un POST con `fetch`, exige ZDR, valida con Zod y normaliza errores. |
| `domain/ai/fingerprints.ts` | Huella material (por control) y huella técnica (por activo), con la evidencia saneada. |
| `domain/ai/explain-control.ts`, `validate-explanation.ts` | Prompt, salida y validación de las explicaciones. |
| `domain/ai/explanations.ts` | Estado derivado, lectura para `risk/latest` y job `explain-controls`. |
| `domain/ai/suggest-asset-type.ts`, `asset-suggestions.ts` | Prompt, salida cerrada, origen visible y job `suggest-asset-types`. |
| `domain/ai/ai-requests.ts` | Fila de `ai-requests` + evento de AuditLog en la misma transacción; tope diario. |
| `domain/ai/grounding.generated.ts` | Grounding empaquetado (generado; ver §6). |
| `collections/AiRequests` | Un registro por envío a OpenRouter. Sin acceso por REST. |
| `endpoints/risk.ts` | `explanations` en `GET /v1/risk/latest`. |
| `endpoints/assetTypeSuggestion.ts` | `GET /v1/assets/:id/type-suggestion`. |
| `modules/risk/components/ControlExplanation.tsx` | Explicación en el detalle del control elegido en «Controles» (`RiskControls`), junto a «En qué se basa». |
| `modules/assets/components/AssetTypeSuggestionNote.tsx` | Origen de la sugerencia en el detalle y en el modal de identificación. |

## 2. Configuración

| Variable | Uso |
|---|---|
| `OPENROUTER_API_KEY` | Sin ella, todo apagado. |
| `SIAM_AI_EXPLANATION_MODEL` / `SIAM_AI_ASSET_MODEL` | Slug de OpenRouter. Sin slug, ese uso queda apagado. |
| `SIAM_AI_EXPLANATION_DAILY_LIMIT` / `SIAM_AI_ASSET_DAILY_LIMIT` | Tope por organización y día UTC (30 y 50). Separados: un escaneo masivo no consume el cupo de las explicaciones. `0` apaga ese uso. |

Antes de habilitar un modelo, o al cambiarlo, correr `pnpm ai:eval` y revisar las salidas a mano.

## 3. Cliente

- Cada request lleva `provider: { data_collection: 'deny', zdr: true, require_parameters: true }` y
  `response_format` `json_schema` estricto (generado del Zod con `z.toJSONSchema`). Única excepción:
  un slug `:free` va sin esas exigencias (sus endpoints registran prompts; solo datos de prueba) y
  `config.ts` lo rechaza con `NODE_ENV=production`.
- Un `AbortSignal.timeout(30 s)` nuevo por intento.
- Reintentos: uno ante falla transitoria (con backoff o `retry-after`), uno ante truncamiento (doble
  de `max_tokens`) y uno ante salida inválida o rechazada. El uso se suma entre intentos.
- `max_tokens` incluye el razonamiento de los modelos que razonan (4000 explicación, 2000 activo):
  `finish_reason: length` sin contenido cuenta como truncamiento, no como falla del proveedor.
- Errores: `rate_limited` (429), `no_compliant_provider` (404: ningún endpoint cumple ZDR y salida
  estricta; no se reintenta en el momento), `timeout`, `upstream` son **transitorios**;
  `invalid_output` y `validation_failed` son **de contenido** y bloquean esa huella 24 h; `account`
  (401/402/403: key inválida, sin crédito o tope de la key) la bloquea 1 h. Mientras dura el
  bloqueo el estado es `unavailable`.
- **Fallas de la key o del modelo** (`account` y `no_compliant_provider`, `KEY_LEVEL_AI_ERRORS`):
  fallarían igual en cualquier organización, así que el job corta toda la corrida en el primer
  intento (`stopsRun`, log de nivel `error`). Esas filas no cuentan para el tope diario de la
  organización. Mientras la key esté caída hay un solo pedido fallido por job y corrida, y al cargar
  crédito se recupera sola en la corrida siguiente. Cada job usa un solo modelo para todas las
  organizaciones; con modelos por organización, `no_compliant_provider` no podría cortar la corrida
  entera.

## 4. Explicaciones por control

**Qué viaja.** Clave y título del control, motivos de la lista Deficiencias (texto de pregunta y
opción, clase, prioridad, ajustes), los pares tipo × criticidad afectados y el nivel de madurez
(«Desconocido» si falta: nunca se asume Avanzado). Nunca IPs, MACs, hostnames, personas, nombre de
la organización, textos libres ni cantidades. Por eso no hay seudónimos: ningún activo individual
sale de SIAM. El `system` lleva instrucciones, Reglas Globales §6–§7, el Diccionario de Madurez, la
Matriz de Impacto y la ficha del control.

**Huella material** (`controlFingerprint`): hash de ese mismo bloque más versión de prompt, versión
de grounding y modelo. La cambian un motivo nuevo o quitado, su prioridad o clase, el conjunto de
tipos o criticidades afectados, la madurez y las versiones. No la cambian cantidades, fechas,
índice ni cobertura.

**Validación** (`validateExplanation`): rechaza controles no recibidos, `CVE-`, `%`, cantidades de
activos («3 servidores») y números a ≤ 3 palabras de índice, cobertura, prioridad, importancia,
puntos o deficiencia. Acepta «ISO 27001», «2FA», «TLS 1.2» y plazos.

**Estado** (derivado al leer, nunca guardado), en este orden:

| Condición | Estado | Qué ve la persona |
|---|---|---|
| IA apagada | `unavailable` | Solo el texto determinístico. |
| Fila `generated` con la huella actual | `current` | Texto de IA con etiqueta y fecha; los motivos de SIAM plegables. |
| Fallo de contenido con la huella actual en las últimas 24 h | `unavailable` | Solo el determinístico (nunca «en preparación» indefinido). |
| Fila `generated` anterior con otra huella | `stale` | Primero el determinístico; debajo la IA con «Hay cambios…». |
| Nada de lo anterior | `pending` | Determinístico + «Explicación de IA en preparación». |

Solo en la última evaluación de organización: en una oficina o en el consolidado de oficinas
asignadas se vería una explicación que describe otras oficinas.

**Job `explain-controls`** (cola `ai`, cada 10 min, exclusivo): por organización activa con
`risk_score`, espera 30 min desde `evaluated_at` (alguien puede estar cargando datos), calcula las
huellas y genera las `pending`/`stale` hasta su tope. Solo explica los controles que muestra la
lista Deficiencias (`listedDeficiencyControls`, la misma regla `listedPriority` que
`buildRiskLists`: prioridad Media o más en un motivo no subordinado), en el orden de la lista
(prioridad, importancia, clave): si el tope corta, quedan afuera los menos relevantes. El bloque que
viaja sigue incluyendo los motivos bajos y subordinados del control, y el prompt pide centrarse en
los de prioridad Media o más.

## 5. Sugerencia de tipo de activo

**Candidatos:** activos de red no retirados sin confirmar (`identified = false` o `needs_review`)
cuya heurística no es `likely` coherente (`possible`, `unknown` o `conflicting`: dos categorías con
peso ≥ 2), sin fila previa para esa misma huella técnica. Nunca dentro de la ingesta.

**Evidencia, minimizada y no confiable:** fabricante, tipo de MAC, primera etiqueta del hostname
(minúsculas, `[a-z0-9-]`, ≤ 32; sin dominio, que delataría organización, ISP o topología), nombres
NetBIOS/mDNS con el mismo trato, coincidencia con gateway, si aloja el escáner, hasta 3 candidatos de
SO con su precisión, y puertos **abiertos** con producto/nombre (imprimibles, ≤ 48). Nunca versión,
`extra_info`, CPE ni scripts. Va como `untrusted_evidence` y el `system` aclara que no contiene
instrucciones. Riesgo residual documentado: la primera etiqueta puede contener un nombre propio
(«laptop-juan»); lo cubren ZDR y el aviso de privacidad.

**Huella técnica:** hash de esa evidencia + versión de prompt + modelo. Un reescaneo idéntico, con
servicios en otro orden o con otros puertos cerrados/filtrados no la cambia.

**Salida cerrada:** `type` de `SCANNED_ASSET_TYPE_VALUES`, `confidence` (`low`/`medium`/`high`) e
ids de señales recibidas. La UI muestra las etiquetas de SIAM para esos ids, nunca texto del modelo.

**Origen visible:** con solo reglas del escaneo no se muestra un origen aparte (la tarjeta de
identificación ya dice el tipo y en qué se basa); si interviene la IA: «Sugerido por IA», «Esperando
sugerencia de IA» o «Las reglas y la IA no coinciden» (las dos visibles; el modal no preselecciona tipo). La IA nunca
escribe `confirmed_type`. Los candidatos de SO solo muestran su valor a quien puede leer evidencia
técnica (`scan-reports.read_technical`).

## 6. Grounding

`documentation/` no llega al contenedor. `pnpm generate:grounding` empaqueta en
`domain/ai/grounding.generated.ts` Reglas Globales desde §6, el Diccionario, la Matriz y la ficha de
cada clave de `RISK_CONTROLS_V2`. Nunca `investigacion-grounding.md` ni `ImplementaciónPráctica`.
`GROUNDING_VERSION` es parte de la huella: editar una ficha y regenerar vuelve `stale` las
explicaciones de ese contenido. `domain/ai/grounding.test.ts` falla si el archivo quedó viejo.

## 7. Auditoría y costo

Cada envío (también los fallidos: los datos ya salieron) es una fila de `ai-requests` y un evento
`ai.explanation_generated` o `ai.asset_type_suggested` (categoría `ai_processing`, origen `job`,
actor `system`, entidad `ai_request`) en la misma transacción. El payload lleva control o activo,
huella, modelo, versiones y resultado; nunca el prompt ni la respuesta. Registro: N17 y N18 en
`domain/audit/coverage.ts`. La fila guarda tokens, costo en USD reportado por OpenRouter e id de
generación.

## 8. Evaluación y medición

- `pnpm ai:eval`: corre `domain/ai/eval-cases.ts` (casos 1–7 de la propuesta §9 que llegan a
  Deficiencias) contra el modelo configurado, aplica la validación y las afirmaciones negativas e
  imprime todo para revisar a mano. Un `no_compliant_provider` indica que el modelo no sirve.
- `pnpm ai:asset-accuracy`: precisión de la heurística (`likely`, `possible`) y de la IA contra los
  tipos confirmados. Los umbrales de `likely` no cambiaron: se ajustan con estos datos.

## 9. Sección «Inteligencia artificial» del panel de plataforma

`/artificial-intelligence` (solo platform admin, nunca con `?asOrganization=`):

- **Uso y costo** (`GET /v1/platform-admin/ai/usage?days=7|30|90`): totales de la plataforma y por
  organización (requests, fallidas con desglose por tipo, tokens, costo que reporta OpenRouter). Suma
  en `domain/ai/usage.ts` sobre las filas de `ai-requests`, tipada, sin SQL crudo.
- **Hoy contra tope:** `requestsToday`, la misma función con la que el job frena; cuenta generadas y
  fallidas desde las 00:00 UTC, sin las fallas de la key o del modelo. El tope efectivo sale de `aiConfigFor`, igual que en los jobs.
- **Saldo de la key** (`GET /v1/platform-admin/ai/key`): `GET https://openrouter.ai/api/v1/key`
  (tope, restante, usado). Endpoint aparte: cambiar el período no vuelve a llamar a OpenRouter.
- **Control por organización** (`POST /v1/platform-admin/organizations/:id/ai`), guardado en el grupo
  `ai` de `Subscriptions` (que la organización no puede leer):
  - **Suspender** (motivo obligatorio): los jobs no envían nada y el portal del cliente muestra solo
    el texto de SIAM (también oculta lo ya generado). La sección Inteligencia artificial sigue mostrando su historial.
  - **Topes propios** por uso: vacío = el por defecto; `0` apaga ese uso solo para esa organización.
    Nunca habilitan un uso apagado en el entorno.
- **Topes por defecto de la plataforma** (`POST /v1/platform-admin/ai/defaults`, global
  `ai-settings`): valen para toda organización sin tope propio. Precedencia: tope propio → por
  defecto de la plataforma → `SIAM_AI_*_DAILY_LIMIT`. Auditado como `ai.default_limits_change` en la
  cadena `platform`. Se editan desde la tarjeta de cada modelo.
  - Auditado (categoría `ai_configuration`): `organization.ai_suspend`, `organization.ai_resume`,
    `organization.ai_limits_change` (N19). Sin cambios reales no se escribe nada.
- En Organizaciones, un badge «IA suspendida» al lado del nombre.
