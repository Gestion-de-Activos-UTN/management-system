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
| `modules/risk/components/ControlExplanation.tsx` | Explicación en el detalle del control elegido en «Controles» (`RiskControls`), junto a «En qué se basa»: resumen y un bloque por motivo (título de SIAM, por qué, qué podría pasar, qué hacer). |
| `modules/assets/components/AssetTypeSuggestionNote.tsx` | Tabla de fuentes de la sugerencia (reglas, IA) en el detalle y en el modal de identificación. |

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
- Un `AbortSignal.timeout(60 s)` nuevo por intento (solo jobs: una explicación por motivo con un modelo que razona supera los 30 s).
- Reintentos: uno ante falla transitoria (con backoff o `retry-after`), uno ante truncamiento (doble
  de `max_tokens`) y uno ante salida inválida o rechazada (reparación dirigida, §4). El uso se suma entre intentos.
- `max_tokens` incluye el razonamiento de los modelos que razonan (6000 explicación, 2000 activo):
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
opción, clase, si es obligatorio y de qué otro motivo es consecuencia) y el nivel de madurez
(«Desconocido» si falta: nunca se asume Avanzado). **Nada que dependa de los equipos**: ni tipo, ni
criticidad, ni prioridad, ni ajustes. El texto se genera una vez por organización y se muestra en toda
oficina que comparta el motivo: con esos datos, una oficina leería sobre los equipos de otra. La
pantalla los muestra al lado, calculados para cada alcance. Nunca IPs, MACs, hostnames, personas, nombre de
la organización, textos libres ni cantidades. Por eso no hay seudónimos: ningún activo individual
sale de SIAM. El `system` lleva instrucciones, Reglas Globales §6–§7, el Diccionario de Madurez, la
Matriz de Impacto y la ficha del control.

**Huella material** (`controlFingerprint` sobre `explanationMaterial`): hash de ese mismo bloque y de
las identidades de sus motivos, más versión de prompt, versión de grounding y modelo. La cambian un
motivo nuevo o quitado, que pase a ser obligatorio o deje de serlo, su texto en el catálogo, la madurez
y las versiones. No la cambian tipos ni criticidades de los equipos, cantidades, fechas, índice ni
cobertura.

**Salida, por motivo** (`EXPLANATION_PROMPT_VERSION = 'explanation-v5'`):
- El prompt agrupa los motivos del control por **identidad** (`reasonIdentity`: código, pregunta, opción, chequeo y servicio; sin prioridad) y los numera `m1…mn` (`promptMotives`).
- **Como máximo 5 motivos por control** (`MAX_PROMPT_MOTIVES`): primero los obligatorios y, entre ellos, los de mayor prioridad. A.8.21 tiene uno por servicio no permitido, sin límite, y no entrarían en los tokens ni en el tiempo de un pedido. El resto conserva el texto de SIAM. Al generar un control recortado, el job deja un `warn` en el log con el total y los enviados: si se repite, revisar el tope.
- Cada motivo lleva `obligatorio`: los que figuran en Deficiencias (prioridad Media o más, no subordinados) deben explicarse; los bajos o subordinados, solo si aportan.
- El modelo devuelve `{ resumen, motivos: [{ id, por_que, consecuencias, acciones }] }`. El resumen es general del control y no nombra motivos, para poder mostrarlo en cualquier alcance.
- Al guardar, cada `id` se reemplaza por la identidad del motivo (`StoredExplanation`): el texto queda atado al motivo y la vista de una oficina puede quedarse solo con los suyos.
- Estilo: tercera persona para lo declarado y acciones en infinitivo. La sugerencia de completar el perfil de madurez la muestra la pantalla, no el modelo.

**Validación por ítem** (`checkExplanation`), permisiva a propósito porque la etiqueta ya avisa que la IA puede equivocarse:
- Cada texto se revisa con `textProblem`: controles no recibidos, `CVE-`, `%`, cantidades de activos («3 servidores»), números a ≤ 3 palabras de índice, cobertura, prioridad, importancia, puntos o deficiencia, y **citas normativas** (ley, decreto, resolución, disposición, artículo) cuyo número normalizado («Ley N° 25.326» = «25326») no figure en el grounding del control. Reconoce listas («artículos 9 y 10») y normas citadas por su nombre («Ley de Protección de Datos Personales N° 25.326»). No detecta una ley nombrada sin número ni un número a más de 80 caracteres o en otra oración: eso solo lo prohíbe el prompt. Acepta «ISO 27001», «2FA», «TLS 1.2» y plazos.
- Una consecuencia o acción inválida o de más de 320 caracteres **se descarta sola**, y cada lista se recorta a 3. Un motivo desconocido o repetido se ignora.
- Se rechaza la respuesta si falla el resumen o un «por qué», si un motivo se queda sin consecuencias o sin acciones, o si falta un motivo obligatorio.
- Hoy el grounding no cita normas argentinas (el bullet «Marco Legal Argentino» se perdió al pasar las fichas al motor v3), así que cualquier cita legal se descarta.

**Reparación dirigida** (`chatJson`): el reintento por contenido rechazado no reenvía lo mismo. Agrega la respuesta rechazada como turno `assistant` y un `user` con el motivo del rechazo (`repairMessage`): el modelo corrige solo eso. Es el «proceso en fases» elegido (generar → validar por ítem → reparar), con una sola llamada por control y no una por motivo.

**Solo se muestra como desactualizada** una explicación de la misma versión de prompt: otra versión tiene otra forma.

**Estado** (derivado al leer, nunca guardado), en este orden:

| Condición | Estado | Qué ve la persona |
|---|---|---|
| IA apagada | `unavailable` | Solo el texto determinístico. |
| Fila `generated` con la huella actual | `current` | Texto de IA con etiqueta y fecha; los motivos de SIAM plegables. |
| Fallo de contenido con la huella actual en las últimas 24 h | `unavailable` | Solo el determinístico (nunca «en preparación» indefinido). |
| Fila `generated` anterior con otra huella | `stale` | Primero el determinístico; debajo la IA con «Hay cambios…». |
| Nada de lo anterior, o `stale` sin ningún motivo en común con lo que lista el alcance | `pending` | Determinístico + «Explicación de IA en preparación». |

**Alcances** (`explanationViews`, en `GET /v1/risk/latest`):
- Las explicaciones se generan una vez por organización, sobre su última evaluación. Se muestran en todos los alcances: organización, oficina y consolidado de oficinas asignadas.
- **El servidor recorta** cada explicación a los motivos que tienen las deficiencias del alcance para ese control. Una oficina nunca recibe texto sobre otra.
- Si el alcance ve solo una parte de los motivos, no recibe el resumen (podría nombrar algo de otra oficina) y la vista lleva `partial`, con la nota «se muestra solo lo que corresponde a este alcance». Si no queda ningún motivo, no hay texto de IA; si además el texto era viejo (`stale`) y el alcance lista el control, se muestra «en preparación».
- Cada motivo se titula como en la lista «En qué se basa» (`motiveHeading` sobre `reasonDisplay`): para una respuesta, la pregunta y debajo «Respondiste: …»; nunca con texto del modelo.
- La respuesta incluye `maturity_unknown`: la pantalla avisa que las acciones son generales porque falta el perfil de madurez.
- En una evaluación histórica no hay explicaciones: la huella describe la última.

**Pendientes no usa IA.** En el detalle del control, «Falta información» lleva un texto fijo: mientras falte, SIAM no sabe si eso cumple, no suma deficiencia ni la descarta, y baja la información disponible del control.

**Job `explain-controls`** (cola `ai`, cada 10 min, exclusivo): por organización activa con
`risk_score`, calcula las huellas y genera las `pending`/`stale` hasta su tope.

**Espera por control** (`quietWait`):
- Cada control espera 30 min desde el último **cambio de su huella**, no desde el último recálculo: alguien puede estar cargando datos.
- Los recálculos sin cambio material (cada escaneo de cualquier oficina, un agente que pasa de online a offline o al revés) no reinician la espera. Antes la reiniciaban, y una organización con varias oficinas escaneando cada hora nunca recibía explicaciones.
- Una huella nueva arranca en el `evaluated_at` de la evaluación que la trae.
- Si la huella sigue cambiando, a las 2 h (`MAX_QUIET_WAIT_MS`) se genera igual.
- El estado vive en memoria del proceso (`globalThis`, sobrevive al HMR) y solo guarda los controles en espera. Un reinicio vuelve a contar desde el último `evaluated_at`. Solo explica los controles que muestra la
lista Deficiencias (`listedDeficiencyControls`, la misma regla `listedPriority` que
`buildRiskLists`: prioridad Media o más en un motivo no subordinado), en el orden de la lista
(prioridad, importancia, clave): si el tope corta, quedan afuera los menos relevantes. El bloque que
viaja sigue incluyendo los motivos bajos y subordinados del control, y el prompt pide centrarse en
los obligatorios (prioridad Media o más).

## 5. Sugerencia de tipo de activo

**Candidatos:** activos de red no retirados sin confirmar (`identified = false` o `needs_review`)
cuya heurística no es `likely` coherente (`possible`, `unknown` o `conflicting`: dos categorías con
peso ≥ 2), sin fila previa para esa misma huella técnica. Nunca dentro de la ingesta.

**Evidencia, minimizada y no confiable:** fabricante, tipo de MAC, primera etiqueta del hostname
(minúsculas, `[a-z0-9-]`, ≤ 32; sin dominio, que delataría organización, ISP o topología), nombres
NetBIOS/mDNS con el mismo trato, coincidencia con gateway, si aloja el escáner, hasta 3 candidatos de
SO con su precisión, y puertos **abiertos** con producto/nombre (imprimibles, ≤ 48). Nunca versión,
`extra_info`, CPE ni scripts. Va como `untrusted_evidence` y el `system` aclara que no contiene
instrucciones. Cada `<` viaja como `\u003c`, así un banner no puede cerrar el bloque de evidencia. Riesgo residual documentado: la primera etiqueta puede contener un nombre propio
(«laptop-juan»); lo cubren ZDR y el aviso de privacidad.

**Huella técnica:** hash de esa evidencia + versión de prompt + modelo. Un reescaneo idéntico, con
servicios en otro orden o con otros puertos cerrados/filtrados no la cambia.

**Salida cerrada:** `type` de `SCANNED_ASSET_TYPE_VALUES`, `confidence` (`low`/`medium`/`high`) e
ids de señales recibidas. La UI muestra las etiquetas de SIAM para esos ids, nunca texto del modelo.

**Origen visible:** la tarjeta «Identificación sugerida» (y el modal de identificación) muestra una
tabla por fuente: reglas del escaneo (tipo y «Probable»/«Posible», o «Sin datos suficientes») e IA
(tipo, confianza y fecha, o «Pendiente»). Si no coinciden, un aviso «Las fuentes sugieren tipos
distintos» y los pasos de confirmación pasan a ser los generales; el modal no preselecciona tipo. La
evidencia de cada fuente va plegada, como etiqueta y valor. La IA nunca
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

- `pnpm ai:eval`: corre `domain/ai/eval-cases.ts` contra el modelo configurado e imprime todo para revisar a mano. Incluye los casos 1–7 de la propuesta §9 que llegan a Deficiencias, más tres propios: B.1 (varios motivos, madurez desconocida, tentación de citar una ley), B.2 (un motivo subordinado) y B.3 (más motivos que el tope: mirar tokens, truncamiento y tiempo). Aplica la validación y las afirmaciones negativas (`mustNot`, que no marcan una negación como afirmación). Al final, una línea por caso con motivos, ítems descartados, si hubo reparación, tokens y costo. Un `no_compliant_provider` indica que el modelo no sirve.
- `pnpm ai:eval:assets`: casos fijos de tipo de activo (`ASSET_EVAL_CASES`) con el tipo esperado, incluidos un hostname y un banner con instrucciones inyectadas, un banner que intenta cerrar el bloque y uno legítimo con `<`. La evidencia viaja entre `<evidencia_no_confiable>…</evidencia_no_confiable>` (`ASSET_PROMPT_VERSION = 'asset-type-v3'`).
- `pnpm ai:asset-accuracy`: precisión de la heurística (`likely`, `possible`) y de la IA contra los
  tipos confirmados. Los umbrales de `likely` siguen iguales. Con esta medición (2026-12-14) se
  corrigieron reglas de `inferDeviceCategory`: SMB en Linux suma a servidor (RDP no: sigue siendo un escritorio), Synology/QNAP son
  servidor, `ap-`/switch son `network_device` y OpenSSH ya no se cuenta además del puerto 22.

## 9. Sección «Inteligencia artificial» del panel de plataforma

`/artificial-intelligence` (solo platform admin, nunca con `?asOrganization=`). Arriba, las alertas y las cifras del período; debajo, dos pestañas: **Resumen** (en orden: un modelo por tarjeta con los topes por defecto, valoraciones y precisión, errores del período y, al final, los gráficos) y **Organizaciones** (tabla y acciones):

- **Uso y costo** (`GET /v1/platform-admin/ai/usage?days=7|30|90`): totales de la plataforma y por
  organización (requests, fallidas con desglose por tipo, tokens, costo que reporta OpenRouter). Suma
  en `domain/ai/usage.ts` sobre las filas de `ai-requests`, tipada, sin SQL crudo.
  El período va desde las 00:00 UTC del primer día, así los totales y la serie diaria cubren los
  mismos días.
- **Resumen** (misma respuesta, sin consulta nueva a `ai-requests`):
  - Dos gráficos de barras (`@mantine/charts`): costo por día, y requests por día apiladas en
    generadas/fallidas. Cada uno con su eje; colores validados para daltonismo (azul y rojo).
  - Valoraciones del período (votos creados o cambiados): porcentaje de 👍 y motivos de 👎.
  - Precisión sobre **todos** los tipos confirmados por personas, no solo el período: heurística
    «probable» y «posible», e IA (`domain/ai/asset-accuracy.ts`, la misma función que
    `pnpm ai:asset-accuracy`).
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
- **Generar ahora** (`POST /v1/platform-admin/organizations/:id/ai/run`, body `{ use: 'explanations' | 'asset_types' }`):
  - Encola el job de ese uso solo para esa organización, con `input: { organization_id, force: true }`. Responde 202 y el job corre en el minuto siguiente.
  - Saltea la espera por control y el bloqueo de 24 h de las fallas de contenido. En activos, también reenvía las huellas que solo tienen fallas.
  - **Respeta** el tope diario y la suspensión. Responde 409 si la organización está inactiva, si su plan no incluye la función, si la IA está suspendida o apagada, si el tope del día está agotado o si ya hay una corrida pendiente para esa organización (`already_queued`).
  - El chequeo de duplicados va dentro de la transacción y del lock de la organización, así que dos clics no encolan dos corridas. Si el proceso muere a mitad de una corrida, `recoverJobsOnStartup` la retoma al arrancar; si no, el 409 y la clave exclusiva quedarían para siempre.
  - Auditado como `ai.run_requested` (N19), en la misma transacción que encola el job.
  - En la tabla: botón con menú «Explicaciones» / «Tipos de activo». Cada opción bloqueada dice por qué.
- En Organizaciones, un badge «IA suspendida» al lado del nombre.
- **Alertas:**
  - En la página: roja si sigue vigente una falla de la key o del modelo (`account`,
    `no_compliant_provider`) de las últimas 24 h, roja si OpenRouter no responde a la consulta del saldo, amarilla si queda
    menos del 10 % del tope de la key.
  - En el menú lateral, un indicador «!» en «Inteligencia artificial» con la primera condición.
    Lo alimenta `GET /v1/platform-admin/ai/health`: solo lee `ai-requests`, **nunca** llama
    a OpenRouter, así que no suma latencia a la navegación (`staleTime` 5 min).
  - **Falla vigente** (`activeKeyFailure`): una de `account` se limpia con cualquier respuesta
    posterior del modelo, de cualquier uso (la key es compartida); una de `no_compliant_provider`, solo
    con una del mismo uso (cada uno tiene su modelo). Después de cargar crédito, la alerta se va con el
    primer pedido que responda, no al instante. `key_failures_24h` es solo informativo.
  - Las alertas son solo para la plataforma: el usuario de la organización no ve fallas de la key.

### Valoración de las explicaciones

- En la tarjeta del control, 👍/👎; el 👎 pide un motivo de una lista cerrada («Tiene errores», «Es
  poco clara», «No aplica a la organización»). Lo puede usar quien puede leer el riesgo de la
  organización; nunca el platform admin (tampoco con `?asOrganization=`).
- `POST /v1/risk/explanations/:id/feedback` (`id` = el `ai-request` de la explicación, que viaja en
  la vista). Colección `ai-feedback`, un voto por persona y explicación: votar otra vez lo reemplaza;
  el mismo voto no escribe nada. Auditado como `ai.explanation_feedback` (N20, categoría «Valoraciones
  de IA») con el voto anterior y el nuevo.
- Al regenerarse la explicación, el voto queda en la anterior: se mide qué texto se valoró.
