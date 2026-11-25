# Contrato de `POST /api/analyze` (modo asíncrono)

> Fuente técnica de verdad: `src/app/api/analyze/route.ts`,
> `src/app/api/analyze/queue-status/route.ts`, `src/app/api/analyze/active/route.ts`.
> Este documento describe el **código actual**; no crea ni garantiza una API pública.
> No hay consumidores externos activos confirmados desde este repositorio.

## Autenticación (cuatro ramas; ambigüedades rechazadas)

| Rama | Requisito | Respuesta |
|---|---|---|
| **ServiceKey** (G3) | Header `Authorization: Bearer gsk_v1_…` con scope **`analyze:write`**; identidad **fija del registro** (`identity.userId`), nunca elegible desde el cliente | `202` + `jobId` |
| **Sesión web** | Cookie de sesión + CSRF (`validateCsrf`) | `202` + `jobId` (abajo) |
| **API key** (heredada) | Header `x-api-key` con el valor de la variable `TELEGRAM_BOT_SECRET_TOKEN` + campo `telegramId` en el payload (usuario buscado por `telegramId`; sin él →401) | `202` + `jobId` |
| **Guest (anónimo)** | CSRF +1 análisis/IP cada24h | **`200` SÍNCRONO** con `{guest:true, result}` — **no** usa cola ni `jobId` |

Reglas de resolución (en este orden):

1. **Ambigüedades → `400 "Credenciales ambiguas"`** (rechazo explícito, sin
   fallback y **antes de validar**): sesión + ServiceKey; ServiceKey + `x-api-key`.
2. ServiceKey inválida/revocada/expirada/malformada → **`401` genérico idéntico**
   (no revela el motivo). Scope `analyze:write` ausente → **`403` genérico**.
   El token se valida con `validateServiceKey()` (tiempo constante, fail-closed).
3. Sesión → flujo CSRF actual intacto. Sin ninguna credencial → guest.
4. `x-api-key` sin ServiceKey ni sesión → rama heredada histórica intacta.

> **Defecto heredado documentado (no corregido):** la rama `x-api-key` hace
> `req.clone().json()` sobre un body `multipart/form-data` → lanza → `500`.
> Es el comportamiento histórico conservado por alcance; no afecta a ServiceKey
> (la ambigüedad se rechaza antes). Corrección independiente: requiere
> autorización aparte. Ver `docs/SERVICE-KEY.md`.

## Payload (multipart/form-data)

- **`photos`**: obligatorio (≥1), `image/*`, ≤10 MB por imagen.
- Campos opcionales validados por esquema **estricto**: `concerns`, `age`,
  `gender`, `climate`, `routine`, `language`, `clientId` (cualquier otro campo
  → `400`).
- **`clientId`**: debe pertenecer al usuario autenticado (esteticista
  propietaria) → si no, `400`.
- **`Idempotency-Key`** (header o campo): opcional, formato
  `[A-Za-z0-9_-]{16,64}` → inválida: `400`.

## Respuesta de aceptación — `202 Accepted`

```json
{
  "success": true,
  "status": "PENDING",
  "message": "Tu análisis está en proceso. No necesitas reintentar: esta página lo recuperará automáticamente.",
  "jobId": "<id del trabajo>",
  "position": 1,
  "deduped": false
}
```

Nombres y valores exactos según el código. Significado:

- `jobId` — identificador del trabajo persistido (guardarlo).
- `position` — posición estimada en cola.
- `deduped` — `true` cuando la solicitud se resolvió reutilizando un trabajo
  existente (misma operación lógica) sin crear otro ni cobrar de nuevo.

## Semántica de idempotencia

- Misma clave + mismo payload → **mismo `jobId`** (sin segundo trabajo ni segundo cargo).
- Misma clave + payload distinto → **`409 Conflict`** (mensaje de conflicto de clave).
- Claves distintas + mismo contenido en vuelo → se reutiliza el trabajo en vuelo (`deduped: true`).
- El cliente **debe conservar la clave** entre reintentos del mismo payload y
  **generar clave nueva** cuando el payload cambie o el intento termine en fallo terminal.

## Consulta de estado

### `GET /api/analyze/queue-status?jobId=<id>`

- **Autenticación (G4): sesión web (`getServerSession`) O ServiceKey con scope
  `analyze:read`** (`Authorization: Bearer gsk_v1_…`). Sin ninguna → `401`.
  Ambigüedades (sesión+ServiceKey, ServiceKey+`x-api-key`) → `400` sin validar.
  `x-api-key` **no se admite** aquí (solo se detecta para el rechazo).
- Scope insuficiente (p. ej. solo `analyze:write`) → `403`.
- Sin `jobId` → `400`.
- **El mismo `404`** para trabajo inexistente y para trabajo ajeno
  (sin enumeración de identificadores), en ambas autenticaciones.
- Respuesta (`200`): `{ success, data: { status, position, result?, analysisId, error?, createdAt } }`.
- `error` está **sanitizado** (`safeJobError`): nunca contiene texto interno
  del proveedor/BD.

### `GET /api/analyze/active`

- **Autenticación (G4): sesión web O ServiceKey con `analyze:read`** (mismas
  reglas de ambigüedad y `401`/`403` que `queue-status`). Devuelve el trabajo
  reciente **del propietario** (`{jobId, status, analysisId, error, createdAt}`)
  o `404`. El propietario es siempre `identity.userId` (ServiceKey) o
  `session.user.id` (sesión); un `userId` en query se ignora.

> **Estado de la limitación original (Gate4 → G4):** los endpoints de consulta
> **siguen sin admitir `x-api-key`** (sin acceso nuevo del mecanismo heredado).
> La consulta para consumidores máquina está cubierta desde G4 por
> **ServiceKey con `analyze:read`** — consumidores autenticados por API key
> heredada siguen sin mecanismo oficial de consulta (pendiente de inventario y
> transición; ver `docs/SERVICE-KEY.md`).

## Límites y errores

| Caso | Código |
|---|---|
| Credenciales ambiguas (sesión+ServiceKey, ServiceKey+`x-api-key`) | `400` ("Credenciales ambiguas") |
| ServiceKey inválida/revocada/expirada/malformada (motivo nunca revelado) | `401` |
| ServiceKey sin el scope adecuado (`analyze:write`/`analyze:read`) | `403` |
| Límite diario (3/día para planes no esteticista; cuenta `SkinAnalysis` de hoy + trabajos activos) | `429` |
| Rate limit de sesión+IP (5/min) | `400` (mensaje "Demasiadas solicitudes…") |
| Rate limit guest (1/24h por IP) | `429` |
| Validación de payload/fotos | `400` |
| `Idempotency-Key` inválida | `400` |
| Conflicto de clave (`409`) | `409` |
| Límite de cuota (`USAGE_LIMIT`) | `403` |
| Error de validación de IA | `400` |
| Error transitorio de proveedor (timeout/fetch) | `503` |
| Error interno | `500` (mensaje genérico, sin detalles) |

## Compatibilidad: contrato síncrono histórico vs actual

- **Histórico (pre-M3.5.21)**: la misma ruta podía devolver `200` con el
  análisis ya creado (`data.analysis.id` / resultado inmediato) — la propia UI
  conserva una rama de compatibilidad con esa forma.
- **Actual**: `202 Accepted + jobId` + consulta de estado (cola durable).
- **Advertencia**: un consumidor antiguo que espere un análisis inmediato
  (`analysis.id`) **recibirá `202 + jobId` y fallará** si no adapta su flujo a
  guardar `jobId` y consultar `GET queue-status`.
- **Recomendación de transición** (no implementada aquí): anunciar el cambio a
  los posibles titulares de `x-api-key`, documentar el polling y migrarlos a
  ServiceKey (`docs/SERVICE-KEY.md`) en fase autorizada. El soporte de
  `x-api-key` en `queue-status` **no existe** y no está planificado: la vía
  oficial de consulta para consumidores máquina es ServiceKey `analyze:read`.
- El contrato guest (`200` síncrono) **no cambió**.

## Consumidores

- **En este repositorio**: la UI (`src/app/analysis/page.tsx`) con polling de
 2,5 s y tope de10 min (autenticación por sesión).
- **Telegram**: el flujo actual llama al proveedor **directamente**
  (`telegram-analyze.ts`) y **no** consume esta ruta.
- **ServiceKey**: integración implementada (G3/G4) pero **sin claves emitidas**
  — no hay ningún consumidor real todavía.
- **Externos**: posibles titulares del token de `x-api-key` **no verificables
  desde el repositorio** — clasificados como desconocidos/históricos en las
  auditorías OPS (inventario pendiente, ver `docs/M3.5.21-FINAL-REPORT.md`).
