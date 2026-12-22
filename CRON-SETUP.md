# Configuración de Cron Jobs

> Estado verificado contra el código el **2026-12-22** (base `origin/main` = `8d839ff`, que ya incluye TropiPay #24).
> Fuente de verdad de los endpoints: `src/app/api/cron/*/route.ts`.
> Autenticación: `src/lib/cron-auth.ts` (`verifyCronSecret`).

## Cómo se autentican los crons

`verifyCronSecret(req)` acepta **dos** cabeceras (compara en tiempo constante):

| Cabecera | Valor |
|----------|-------|
| `Authorization` | `Bearer <CRON_SECRET>` |
| `x-cron-secret` | `<CRON_SECRET>` (alternativa, sin prefijo) |

- Si `CRON_SECRET` **no está definido** en el entorno, la comparación **falla cerrada** ⇒ `401`.
  (Un despliegue sin `CRON_SECRET` no ejecuta ningún cron.)
- **Excepción**: `GET /api/cron/keep-alive` **no** usa `verifyCronSecret()`; valida en línea
  `authorization === \`Bearer ${CRON_SECRET}\`` ⇒ **solo** acepta `Authorization: Bearer`, no `x-cron-secret`.

## Los 16 endpoints de cron que existen en el código

| # | Endpoint | Método(s) | Propósito | Frecuencia usada |
|---|----------|-----------|-----------|------------------|
| 1 | `/api/cron/keep-alive` | GET | Evita que Render duerma | Cada 5–10 min |
| 2 | `/api/cron/cleanup-notifications` | POST | Elimina notificaciones >48 h | Diario 03:00 |
| 3 | `/api/cron/cleanup-trials` | POST | Expira trials vencidos | Diario 03:05 |
| 4 | `/api/cron/cleanup-cache` | POST | Limpia caché expirada | Diario 03:10 |
| 5 | `/api/cron/cleanup-rate-limit` | POST | Limpia rate limits antiguos | Diario 03:15 |
| 6 | `/api/cron/cleanup-analysis-jobs` | POST | Materializa, reembolsa y purga la cola | Diario 03:25 |
| 7 | `/api/cron/generate-seo` | POST, GET | Genera 1 artículo SEO | Diario 04:00 |
| 8 | `/api/cron/trends-collect` | POST, GET | Recolector de tendencias (allowlist anti-SSRF) | Diario 06:00 |
| 9 | `/api/cron/send-reminders` | GET | Recordatorios de usuarios | Diario 08:00 |
| 10 | `/api/cron/daily-report` | GET | Informe diario de métricas al Telegram | Diario 08:00 |
| 11 | `/api/cron/weather-alert` | GET | Alertas climáticas | Diario 09:00 |
| 12 | `/api/cron/onboarding` | GET | Recordatorios de onboarding en Telegram | Diario 10:00 |
| 13 | `/api/cron/uv-alerts` | GET | Alerta UV ≥ 8 | Diario 12:00 |
| 14 | `/api/cron/subscription-expiring` | POST, GET | Aviso de vencimiento (3 días antes) | Diario 13:00 |
| 15 | `/api/cron/retention` | POST | Re-engancha inactivos | Semanal (lun 03:20) |
| 16 | `/api/cron/emails` | POST | One-off ya ejecutado (no hace falta) | Manual |

> `generate-seo`, `trends-collect` y `subscription-expiring` exponen **POST y GET**; el resto, un solo método.
> Los horarios son **hora de La Habana** (CST, UTC−5) → en UTC son +5 h.

## Tres formas de programarlos

### 1. cron-job.org (histórico)

Jobs existentes (ids anotados en el histórico del repo):

| Job | Endpoint | Horario |
|-----|----------|---------|
| `Keep Alive` | `/api/cron/keep-alive` | `*/10 * * * *` |
| `Cleanup Notificaciones` | `/api/cron/cleanup-notifications` | 03:00 |
| `Cleanup Trials` | `/api/cron/cleanup-trials` | 03:05 |
| `Cleanup Cache` | `/api/cron/cleanup-cache` | 03:10 |
| `Cleanup Rate Limit` | `/api/cron/cleanup-rate-limit` | 03:15 |
| `SEO Generator` | `/api/cron/generate-seo` | 04:00 |
| `Send Reminders` | `/api/cron/send-reminders` | 08:00 |
| `Weather Alert` | `/api/cron/weather-alert` | 09:00 |
| `UV Alerts` | `/api/cron/uv-alerts` | 12:00 |
| `Retention` | `/api/cron/retention` | Lunes 03:20 |
| `Emails Migration` | `/api/cron/emails` | **Deshabilitado** (one-off ya ejecutado) |
| `Daily Report (Telegram)` | `/api/cron/daily-report` | 08:00 (job 8892750) |
| `Telegram Onboarding` | `/api/cron/onboarding` | 10:00 (job 8893015) |

> **El estado real de estos jobs en cron-job.org no se puede verificar desde el repo** (requiere la API key de
> la cuenta). Lo que sí es verificable es que los endpoints existen, su método y su autenticación.
> Para recrearlos o editarlos, la API funciona con:
> ```bash
> curl -H "Authorization: Bearer <API_KEY_CRON_JOB>" https://api.cron-job.org/jobs
> ```

Configuración general por job:

| Campo | Valor |
|---|---|
| **Method** | El de la tabla anterior (GET o POST) |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |
| **Content Type** | `application/json` (solo si el método es POST) |
| **Timeout** | 30 segundos |
| **Timezone** | `America/Havana` |

### 2. GitHub Actions (ya en el repo)

Dos workflows versionados, que **no dependen de cron-job.org**:

| Workflow | Fichero | Qué llama | Programación |
|----------|---------|-----------|--------------|
| Keep Alive | `.github/workflows/keep-alive.yml` | `GET /api/cron/keep-alive` | `*/5 * * * *` |
| Cron Suscripciones | `.github/workflows/cron-suscripciones.yml` | `GET /api/cron/subscription-expiring` | `0 13 * * *` (08:00 La Habana) |

- Necesitan el secreto `CRON_SECRET` en el repositorio (Settings → Secrets → Actions), **con el mismo valor**
  que el de Render.
- ⚠️ El scheduler de GitHub Actions **aplaza y omite** ejecuciones (medidos huecos de 4–17 h). Para el aviso de
  vencimientos (ventana de 3 días) es tolerable; para el keep-alive **no** garantiza que la instancia esté
  siempre despierta. Ver `docs/PERFORMANCE-TTFB-2026-12.md`.
- Ambos workflows tienen `workflow_dispatch` para lanzarlos a mano.

### 3. Cron nativo de Render (comentado)

`render.yaml` incluye el servicio `type: cron` **comentado**: solo funciona en planes de pago (Starter+).
El servicio real está en `plan: free`, así que el cron sería rechazado si se descomentara. Mientras
`plan: free` está activo, el keep-alive lo hace el workflow de GitHub Actions o un pinger externo
(UptimeRobot, cada 5 min).

## Requisitos previos (para recrear desde cero)

1. Crear cuenta en [cron-job.org](https://cron-job.org)
2. Tener configurada la variable `CRON_SECRET` en Render (Dashboard → Environment)
3. La URL base: `https://the-serene-lens-nuevo.onrender.com` (o tu dominio personalizado)

## Detalle por job

### 1. Keep Alive (crítico — evita que Render duerma)

Previene que Render detenga el servidor por inactividad. **El más importante.**
Ejecuta en `runtime = "edge"`.

| Campo | Valor |
|---|---|
| **Title** | Keep Alive |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/keep-alive` |
| **Method** | GET |
| **Schedule** | Cada 10 minutos (`*/10 * * * *`) |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

Respuesta: `200` con `{ status: "ok", timestamp, message }`. Sin secreto ⇒ `401`.

### 2. Cleanup Notificaciones
Elimina notificaciones con más de 48 horas. `POST`, diario a las 03:00.

### 3. Cleanup Trials
Expira trials vencidos y downgradea usuarios a FREE. `POST`, diario a las 03:05.

### 4. Cleanup Cache
Limpia entradas de caché expiradas. `POST`, diario a las 03:10.

### 5. Cleanup Rate Limit
Limpia registros de rate limit antiguos. `POST`, diario a las 03:15.

### 6. Cleanup Analysis Jobs (cola durable)
Materializa, reembolsa y purga trabajos de la cola. `POST`, diario a las 03:25 (propuesta).
El comportamiento exacto está documentado en la sección *Pendiente* al final de este documento y en
`docs/QUEUE-WORKER.md`. Responde `{materialized, refunded, refundPending, abandoned, deleted, retentionDays}`.

### 7. SEO Generator
Genera 1 artículo SEO automáticamente por día. `POST` (también acepta `GET`), diario a las 04:00.

### 8. Trends Collect
Recolector diario de tendencias de skincare. `POST` (también `GET`), diario a las 06:00.
Allowlist anti-SSRF (sólo PubMed y Wikipedia), `redirect: "error"`, timeout 15 s.
Detalle en `docs/CRON-TRENDS.md`.

### 9. Send Reminders
Envía recordatorios configurados por los usuarios. `GET`, diario a las 08:00.

### 10. Daily Report
Informe de métricas de las últimas 24 h al Telegram de los administradores. `GET`, diario a las 08:00.

### 11. Weather Alert
Detecta cambios climáticos significativos y notifica a los usuarios. `GET`, diario a las 09:00.
Usa `TELEGRAM_TOKEN` (no `TELEGRAM_BOT_TOKEN`, que no existe).

### 12. Telegram Onboarding
Secuencia de bienvenida: día 1+ tip de skincare, día 3+ CTA de registro, solo a los chats que hicieron
`/start` y aún no enviaron fotos. `GET`, diario a las 10:00. Deduplica por `TelegramLog`.

### 13. UV Alerts
Alerta cuando el índice UV supera 8. `GET`, diario a las 12:00. Usa `TELEGRAM_TOKEN`.

### 14. Subscription Expiring
Crea una notificación web 3 días antes de que termine una suscripción **activa**. `POST` o `GET`, diario a
las 13:00. Deduplica por título estable (plan + fecha de fin) ⇒ no duplica aunque se reintente.
**No hay renovación automática**: el aviso informa, no promete un cobro.

### 15. Retention (semanal)
Re-engancha usuarios inactivos (>30 días) con una notificación. `POST`, cada lunes a las 03:20.

### 16. Emails (one-off, opcional)
Marca notificaciones antiguas sin email como enviadas. Solo es necesario ejecutarlo **una vez** (o ignorarlo).
`POST`, una sola ejecución manual.

## Resumen de frecuencias

| Cron | Frecuencia | Método |
|---|---|---|
| Keep Alive | Cada 5–10 min | GET |
| Cleanup Notifications | Diario 03:00 | POST |
| Cleanup Trials | Diario 03:05 | POST |
| Cleanup Cache | Diario 03:10 | POST |
| Cleanup Rate Limit | Diario 03:15 | POST |
| Cleanup Analysis Jobs | Diario 03:25 | POST |
| SEO Generator | Diario 04:00 | POST |
| Trends Collect | Diario 06:00 | POST |
| Send Reminders | Diario 08:00 | GET |
| Daily Report | Diario 08:00 | GET |
| Weather Alert | Diario 09:00 | GET |
| Telegram Onboarding | Diario 10:00 | GET |
| UV Alerts | Diario 12:00 | GET |
| Subscription Expiring | Diario 13:00 | POST |
| Retention | Semanal (lun 03:20) | POST |
| Emails | One-off | POST |

## Notas

- Los horarios escalonados (3:00, 3:05, 3:10, 3:15) evitan picos de carga en la base de datos
- El `CRON_SECRET` debe ser el **mismo** que está configurado en las variables de entorno de Render
- En cron-job.org, los headers se agregan en la pestaña "Advanced" → "Add HTTP Header"
- El Keep Alive es el único verdaderamente crítico: sin él, el plan free de Render detiene el servidor
  después de 15 min sin actividad
- Ningún cron acepta `Bearer undefined`: sin `CRON_SECRET` configurado responden `401`

---

## Pendiente: Growth Engine — Cleanup Analysis Jobs

> **STATUS: IMPLEMENTADO en código · ACTIVACIÓN EN cron-job.org no verificada**
> El endpoint existe y está verificado en `src/app/api/cron/cleanup-analysis-jobs/route.ts`.
> Lo que no se ha comprobado es si el job está creado y activo en cron-job.org.

### Identificación

| Campo | Valor |
|---|---|
| Nombre | `Growth Engine — Cleanup Analysis Jobs` |
| Endpoint | `/api/cron/cleanup-analysis-jobs` |
| Método | **POST** |
| Autenticación | `Authorization: Bearer <CRON_SECRET>` (o `x-cron-secret`) |
| Frecuencia recomendada | **Diaria** |
| Hora propuesta | **03:25** (La Habana) |
| Timeout propuesto | **30 segundos** |
| Reintentos propuestos | **Máximo 3** en error/timeout |

### Comportamiento real (verificado en `src/app/api/cron/cleanup-analysis-jobs/route.ts`)

Ejecuta **cuatro pasos, en este orden exacto**:

1. **Materialización** de trabajos `FAILED` con resultado persistido (usa `job.body` original para conservar
   `clientId`/`concerns`; nunca llama a IA).
2. **Reembolsos pendientes** de trabajos `FAILED` (`refundJobUsage`; si el reembolso no se confirma, el trabajo
   **se conserva**).
3. **Transición** de trabajos `PENDING` antiguos → `FAILED` condicional (`CLEANUP_ABANDONED`) con resolución de
   su cargo (o espera de materialización si conserva resultado).
4. **Eliminación segura** solo de trabajos que cumplen: `(COMPLETED ∨ FAILED con reembolso confirmado ∨ FAILED
   entregado)` **y** `(sin resultado ∨ con análisis ya vinculado)`.

**Retención**: `RETENTION_DAYS = 7` días. **Lote**: hasta `TAKE = 100` registros por paso.
**Dependencias**: solo PostgreSQL (sin Redis, sin IA, sin Telegram).
**Idempotencia**: transiciones condicionales (`WHERE status=…`), reembolsos con bandera transaccional y borrado
por predicado → **re-ejecuciones o ejecuciones concurrentes no duplican materializaciones, reembolsos ni borran
de más** (verificado con pruebas: doble ejecución → 1 materialización; carrera cron+worker → 1 fila).

### Respuestas HTTP

| Código | Cuándo |
|---|---|
| `200` | Ejecución correcta; cuerpo `{materialized, refunded, refundPending, abandoned, deleted, retentionDays}` |
| `401` | Sin `Authorization` válido o sin `CRON_SECRET` configurado (fail-closed) |
| `500` | Error global no controlado (cada paso tolera sus errores internos con log) |

### Colisión de horarios (análisis)
El bloque de mantenimiento existente ocupa las **3:00–3:20** (notifications 3:00, trials 3:05, cache 3:10,
rate-limit 3:15, retention 3:20 los lunes) y **SEO a las 4:00**. A las **03:00** colisionaría en el mismo minuto
con `cleanup-notifications` (tablas **disjuntas**: no hay conflicto de datos, solo solape de carga).
**Propuesta: 03:25** — continúa el patrón escalonado del bloque, queda libre de SEO 4:00 y evita el apilamiento.

### Checklist de activación pendiente (posterior a la creación)

1. Job creado con el nombre exacto · 2. Job activado · 3. URL correcta · 4. Método `POST` · 5. Header
`Authorization` correcto · 6. Frecuencia diaria a la hora aprobada · 7. Primera ejecución completada ·
8. Resultado **HTTP 200** · 9. Segunda ejecución sin duplicaciones · 10. Sin errores ni reembolsos duplicados
en logs.

> El **worker interno de la cola NO sustituye a este cron**: ver `docs/QUEUE-WORKER.md`.

---

## Cambios en esta actualización (2026-12-22)

- Se documentan los **16** endpoints de cron reales (antes 11); faltaban `trends-collect`,
  `subscription-expiring`, `daily-report` y `onboarding` en la tabla resumen.
- Se documenta la **cabecera alternativa `x-cron-secret`** que acepta `verifyCronSecret()` (la documentación
  anterior solo mencionaba `Authorization: Bearer`).
- Se aclara la **excepción de `keep-alive`**: valida el secreto en línea y **no** acepta `x-cron-secret`.
- Se añade la sección **"Tres formas de programarlos"** (cron-job.org · GitHub Actions · cron nativo de Render
  comentado) con los dos workflows de `.github/workflows/` y su advertencia sobre los retards del scheduler de
  GitHub (4–17 h medidos).
- `cleanup-analysis-jobs` pasa de "PROPUESTA, no implementada" a **"implementado en código; activación en
  cron-job.org no verificada"** (el endpoint y su comportamiento ya estaban documentados más abajo).
- Se unifica la nomenclatura de horarios (hora de La Habana) y se corrige el texto del cron nativo de Render.
