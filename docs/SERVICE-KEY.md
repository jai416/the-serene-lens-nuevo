# ServiceKey — Autenticación de servicio para el Growth Engine

> Fuentes técnicas de verdad: `src/lib/service-key.ts` (núcleo),
> `prisma/schema.prisma` (modelo `ServiceKey`), `src/app/api/analyze/route.ts`,
> `src/app/api/analyze/queue-status/route.ts`, `src/app/api/analyze/active/route.ts`
> (integración). Este documento describe el **código actual** (fases
> M3.5.21-G1…G5). **No existen endpoints administrativos de gestión de claves.**

## 1. Qué es

ServiceKey es una credencial de **solo texto para consumidores máquina** que
sustituye a la sesión web en las tres rutas de análisis, con identidad fija
propiedad de un usuario registrado y permisos por scope. Diseñada para una
futura transición operativa frente al `x-api-key` heredado (único secreto
compartido de Telegram), **sin retirar todavía ese mecanismo**.

## 2. Formato de la clave

```
gsk_v1_<prefix12hex>_<secret64hex>
```

| Parte | Origen | Entropía |
|---|---|---|
| `gsk_v1` | prefijo fijo de versión (`v1`) | — |
| `<prefix12hex>` | `crypto.randomBytes(6)` | 48 bits (índice de búsqueda) |
| `<secret64hex>` | `crypto.randomBytes(32)` | **256 bits** (el secreto) |

- **Nunca** se usa `Math.random`; el secreto **no se deriva** de identificadores
  de usuario ni se reutiliza entre claves.
- La clave completa **solo se devuelve en el momento de creación** y jamás se
  persiste ni se registra. Validación estricta: regex completa + versión exacta
  (`v9` u otro → rechazo sin consultar la BD).

## 3. Almacenamiento (tabla `ServiceKey`)

| Columna | Contenido |
|---|---|
| `keyPrefix` (único, indexado) | `gsk_v1_<prefix12hex>` → lookup O(1) |
| `keyHash` | `<salt32hex>:<sha256hex(salt + ':' + secret)>` |
| `userId` | **Dueño fijo** (FK → `User(id)` con `CASCADE`) |
| `scopes` | CSV: `analyze:read,analyze:write` (por defecto ambos) |
| `revokedAt` / `expiresAt` / `lastUsedAt` | `DateTime?` |
| `name`, `createdBy` | etiqueta y quién la emitió (auditoría; `createdBy` **no** sustituye la identidad) |

- Salt independiente por clave (`randomBytes(16)`), codificación inequívoca
  `:` (hex no contiene dos puntos). **Nunca** se guarda el secreto en texto
  plano, **nunca** se registra `keyHash` ni la clave completa.

## 4. Validación (`validateServiceKey`)

Orden exacto (cualquier fallo → `null`, misma respuesta, **sin oráculos**):

1. Formato estricto (sin consulta a BD si falla) · 2. Versión `v1` ·
3. Lookup por `keyPrefix` (BD caída → `null`, fail-closed) · 4. `revokedAt` →
rechazo · 5. `expiresAt <= ahora` → rechazo · 6. hash del secreto presentado
con el salt de la fila, comparado con **`crypto.timingSafeEqual`** (tiempo
constante, con guarda de longitudes que nunca lanza) · 7. identidad construida
**exclusivamente de la fila** · 8. `lastUsedAt` best-effort.

**Identidad resultada** (`ServiceKeyIdentity`): `{ kind: "serviceKey", keyId,
userId, scopes, keyPrefix }` — todos los campos del registro persistido. El
cliente nunca aporta `userId`, `scopes` ni `keyId`.

## 5. Revocación y expiración (sin caché de autenticación)

- **No hay ninguna caché de identidad**: cada petición relee la fila.
  Una revocación confirmada en PostgreSQL surte efecto **inmediato** en la
  siguiente validación de **cualquiera** de las tres rutas (verificado en G5:
  misma clave válida → revocada → rechazo inmediato, re-consultando la fila).
- `revokedAt` y `expiresAt` se evalúan **antes** del hash (ahorro de CPU) y
  devuelven el mismo `null` que cualquier otra inválida: **no se distingue**
  si una clave está revocada, expirada, malformada o no existe.
- **Garantía de una petición ya autenticada**: una solicitud que pasó la
  validación completa su curso con su identidad; la revocación bloquea toda
  petición **posterior**.

## 6. Scopes

- Comparación **exacta** sobre el CSV persistido (`split(",")` + trim).
- `analyze:write` → crear trabajos en `POST /api/analyze`.
- `analyze:read` → consultar `queue-status` y `active`.
- **`write` no concede lectura** y **`read` no concede escritura**; una clave
  con ambos hace ambas cosas; scopes desconocidos o prefijos
  (`analyze:writeall`) no conceden nada; scopes enviados por el cliente no
  tienen ninguna autoridad. `analyze:read` se aplica solo a lectura (G4).

## 7. Matriz de permisos (verificada por pruebas)

| Credencial | Crear trabajos | Leer estado | Leer activos |
|---|---:|---:|---:|
| Sesión web | Sí (CSRF) | Sí | Sí |
| Guest | Sí (fluido síncrono `200`) | No (`401`) | No (`401`) |
| ServiceKey `analyze:write` | Sí (`202`) | No (`403`) | No (`403`) |
| ServiceKey `analyze:read` | No (`403`) | Sí (`200`) | Sí (`200`) |
| ServiceKey ambos scopes | Sí | Sí | Sí |
| ServiceKey sin scopes | No (`403`) | No (`403`) | No (`403`) |
| `x-api-key` heredada | Según flujo histórico (ver §9) | No (`401`) | No (`401`) |

## 8. Integración y política de autenticación (las tres rutas)

Orden de resolución en `POST /api/analyze`, `GET queue-status` y `GET active`:

1. Detección: sesión web · `Authorization: Bearer gsk_…` · `x-api-key`.
2. **Ambigüedades → `400 "Credenciales ambiguas"`** (rechazo explícito, **sin
   fallback silencioso** y **antes de validar**):
   - Sesión + ServiceKey → `400`.
   - ServiceKey + `x-api-key` → `400`.
3. Rama ServiceKey: `validateServiceKey(token)` en `try/catch` fail-closed.
   - Inválida/revocada/expirada/malformada/BD caída → **`401` genérico idéntico**.
   - Scope insuficiente (`analyze:write` en POST; `analyze:read` en lectura) → **`403` genérico**.
   - Identidad: **`identity.userId`** → lookup en `User` → propietario de todo el flujo.
4. Rama sesión: exactamente el comportamiento previo (CSRF en POST; sin CSRF en GET).
5. Sin credenciales: en POST → flujo **guest**; en lectura → `401`.
6. `x-api-key` **no se admite** en las rutas de lectura (solo se detecta para
   rechazar la ambigüedad); en POST conserva su rama histórica intacta.

### Ownership

- El propietario proviene **solo** del registro persistido: `queue.add(userId,…)`,
  `getStatus(jobId, userId)`, `getActive(userId)` y el rate limit
  `analyze:${userId}:${ip}` usan siempre la identidad validada.
- `userId`/`telegramId` en el body o en la query **se ignoran** (allowlist de
  campos + pruebas de inyección).
- Trabajo inexistente y trabajo ajeno → **exactamente el mismo `404`** (sin
  enumeración).

## 9. Compatibilidad preservada

- Sesión + CSRF, guest (`200` síncrono), cola durable y contrato `202` intactos.
- `x-api-key` heredada: **sin cambios semánticos**. Defecto preexistente
  documentado y **no corregido**: con `multipart/form-data` la rama legacy hace
  `req.clone().json()` → lanza → `500`. No afecta a ServiceKey (la ambigüedad
  se rechaza antes). Su retirada requiere inventario de consumidores y plan
  autorizados por separado.
- `GET /api/analysis/[id]` queda **excluido** de ServiceKey (decisión G4: es
  el endpoint de resultados con ownership dual propio; los resultados ya son
  consultables con `analyze:read` vía `queue-status`).

## 10. `lastUsedAt` (coalescing de 60 s)

Dos capas, sin estado global: (1) si la marca leída es fresca (<60 s) se omite
la consulta; (2) `updateMany` **condicional en BD** (`lastUsedAt IS NULL OR <
ahora-60s`) como guardia de carrera. Es **best-effort**: un error al actualizar
**nunca** invalida una autenticación correcta (verificado).

## 11. Auditoría y protección de secretos

- Los logs de las tres rutas incluyen, solo para peticiones ServiceKey:
  `userId`, `serviceKeyId`, `serviceKeyPrefix` (auditoría ligera; no hay sistema
  de auditoría nuevo).
- **Nunca** se registra ni se devuelve: la clave completa, el secreto, el header
  `Authorization`, `keyHash` ni el salt. El módulo `service-key.ts` no importa
  `logger` (imposible filtrar por registro). Verificado por pruebas (G3–G5).

## 12. Pruebas (resultados de fases, no de esta fase)

- `src/lib/__tests__/service-key.test.ts`: **19 tests** — generación, hash,
  validación, revocación/expiración, identidad de la fila, `lastUsedAt`,
  ciclo de vida sin caché, concurrencia (G2 + G5).
- `src/app/api/analyze/__tests__/analyze-routes.test.ts`: **55 tests** —
  matriz de permisos, ambigüedades, inyección, ownership, concurrencia,
  fallos de BD y compatibilidad de los tres flujos (G3 + G4 + G5).
- Suite unitaria completa: ver `docs/M3.5.21-CLOSURE.md` (resultados por fase).
- **Pendiente**: integración real contra PostgreSQL en base desechable
  aislada (las suites `*.itest.ts` no cubren ServiceKey todavía).

## 13. Limitaciones conocidas

1. Sin panel administrativo ni endpoints de emisión/revocación (§14).
2. Sin rate limit propio: las rutas de lectura comparten la ausencia de límite
   del polling de sesión (decisión pendiente, fase operativa).
3. Sin inventario de consumidores reales (no se ha emitido ninguna clave).
4. Sin rotación automática ni notificación de expiración.
5. Integración con PostgreSQL real pendiente (todo mockeado hasta la fecha).
6. La validación cuesta1 `findUnique` (+ opcional1 `updateMany`) por petición
   — coste aceptado a cambio de revocación inmediata.

## 14. Procedimiento de administración (estado real)

> **Distinguir tres niveles**: (a) implementado, (b) procedimiento manual
> posible, (c) funcionalidad administrativa **inexistente**.

### (a) Implementado hoy
- Generación criptográfica (`generateServiceKey()`), hash, validación,
  revocación/ expiración efectivas al instante, scopes, auditoría en logs.

### (b) Procedimiento manual posible (requiere autorización explícita por operación)
- **Emisión**: no hay endpoint. Proceso manual futuro: ejecutar
  `generateServiceKey()` en un contexto controlado → `INSERT` con
  `keyPrefix`/`keyHash`/`scopes`/`userId` → entregar la clave **una sola vez**
  por canal seguro → **nunca** registrarla. *(Preparado como procedimiento;
  ninguna operación ejecutada.)*
- **Revocación**: `UPDATE "ServiceKey" SET "revokedAt" = now() WHERE id = '<keyId>';`
  → efecto inmediato en las tres rutas. *(Nunca ejecutado.)*
- **Expiración**: `UPDATE "ServiceKey" SET "expiresAt" = … WHERE id = '<keyId>';`
- **Rotación**: emitir clave nueva → actualizar consumidor → revocar la
  anterior (la revocación es inmediata, así que la ventana la controla el
  consumidor).
- **Gestión de scopes**: `UPDATE "ServiceKey" SET scopes = 'analyze:read' …`
  (recomendado: separar claves de lectura de claves de escritura).
- **Identificación de consumidores**: `name` + `createdBy` en la fila y
  `serviceKeyId`/`serviceKeyPrefix` en los logs.

### (c) Inexistente (NO documentar como disponible)
- Panel administrativo de claves · endpoints CRUD de ServiceKey · emisión
  desde la UI · revocación desde la UI · rotación automática · notificaciones
  de expiración · métricas de uso por clave.

### Respuesta ante filtración
1. Revocar inmediatamente (§b) → todas las rutas dejan de aceptarla en la
   siguiente petición. 2. Identificar el alcance por `serviceKeyId` en logs.
3. Emitir clave nueva por canal seguro. 4. Revisar trabajos creados con esa
   clave (`userId` propietario en `AnalysisJob`). 5. Registrar el incidente.

### Operaciones pendientes de autorización
Emisión de la primera clave real, cualquier revocación/rotación real, migración
de consumidores y retiro de `x-api-key` — todos bloqueados hasta autorización
independiente (ver `docs/M3.5.21-FINAL-REPORT.md`).
