# Configuración de Cron Jobs en cron-job.org

## Estado actual (Nov 2026) — YA CONFIGURADOS

Los 11 jobs existen en cron-job.org y están **activos**. Correcciones aplicadas:
- **Header roto**: tenían `Authorizate: <secret>` (typo + sin `Bearer`) → todos fallaban con
  401. Ahora es `Authorization: Bearer <CRON_SECRET>`
- **Keep Alive**: el schedule era inválido (`-1:00`) → ahora `*/10 * * * *`
- **Timezone**: `America/Havana` (los horarios de abajo son hora de La Habana)
- `Emails Migration` se queda **deshabilitado**: fue un one-off ya ejecutado

**Añadidos en Nov 2026:**
- `Daily Report (Telegram)` — diario 08:00 → `/api/cron/daily-report` (job 8892750)
- `Telegram Onboarding` — diario 10:00 → `/api/cron/onboarding` (job 8893015): tips a chats
  que hicieron /start pero aún no enviaron fotos (tip1 al día 1, CTA al día 3)

Si necesitas recrearlos o editarlos, la API funciona con:
```bash
curl -H "Authorization: Bearer <API_KEY_CRON_JOB>" https://api.cron-job.org/jobs
```

## Requisitos previos (para recrear desde cero)

1. Crear cuenta en [cron-job.org](https://cron-job.org)
2. Tener configurada la variable `CRON_SECRET` en Render (Dashboard → Environment)
3. La URL base: `https://the-serene-lens-nuevo.onrender.com` (o tu dominio personalizado)

## Configuración general (para cada cron)

| Campo | Valor |
|---|---|
| **Method** | Ver tabla abajo (GET o POST) |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |
| **Content Type** | `application/json` (solo si el método es POST) |
| **Timeout** | 30 segundos |

> Reemplaza `<tu_CRON_SECRET>` por el valor real de `CRON_SECRET` de tus variables de entorno en Render.

---

## 1. Keep Alive (crítico — evita que Render duerma)

Previene que Render detenga el servidor por inactividad. **El más importante.**

| Campo | Valor |
|---|---|
| **Title** | Keep Alive |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/keep-alive` |
| **Method** | GET |
| **Schedule** | Cada 10 minutos (en "Minutes" escribir `*/10`) |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 2. Cleanup Notificaciones

Elimina notificaciones con más de 48 horas.

| Campo | Valor |
|---|---|
| **Title** | Cleanup Notificaciones |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/cleanup-notifications` |
| **Method** | POST |
| **Schedule** | Diario a las 3:00 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 3. Cleanup Trials

Expira trials vencidos y downgradea usuarios a FREE.

| Campo | Valor |
|---|---|
| **Title** | Cleanup Trials |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/cleanup-trials` |
| **Method** | POST |
| **Schedule** | Diario a las 3:05 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 4. Cleanup Cache

Limpia entradas de caché expiradas.

| Campo | Valor |
|---|---|
| **Title** | Cleanup Cache |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/cleanup-cache` |
| **Method** | POST |
| **Schedule** | Diario a las 3:10 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 5. Cleanup Rate Limit

Limpia registros de rate limit antiguos.

| Campo | Valor |
|---|---|
| **Title** | Cleanup Rate Limit |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/cleanup-rate-limit` |
| **Method** | POST |
| **Schedule** | Diario a las 3:15 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 6. Send Reminders

Envía recordatorios configurados por los usuarios.

| Campo | Valor |
|---|---|
| **Title** | Send Reminders |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/send-reminders` |
| **Method** | GET |
| **Schedule** | Diario a las 8:00 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 7. Weather Alert

Detecta cambios climáticos significativos y notifica a los usuarios.

| Campo | Valor |
|---|---|
| **Title** | Weather Alert |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/weather-alert` |
| **Method** | GET |
| **Schedule** | Diario a las 9:00 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 8. UV Alerts

Alerta a esteticistas cuando el índice UV supera 8.

| Campo | Valor |
|---|---|
| **Title** | UV Alerts |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/uv-alerts` |
| **Method** | GET |
| **Schedule** | Diario a las 12:00 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 9. SEO Generator

Genera 1 artículo SEO automáticamente por día.

| Campo | Valor |
|---|---|
| **Title** | SEO Generator |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/generate-seo` |
| **Method** | POST |
| **Schedule** | Diario a las 4:00 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

> También acepta GET en la misma URL.

---

## 10. Retention (semanal)

Re-engancha usuarios inactivos (>30 días) con una notificación.

| Campo | Valor |
|---|---|
| **Title** | Retention |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/retention` |
| **Method** | POST |
| **Schedule** | Cada lunes a las 3:20 UTC |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## 11. Emails (one-off, opcional)

Marca notificaciones antiguas sin email como enviadas. Solo es necesario ejecutarlo **una vez** (o ignorarlo).

| Campo | Valor |
|---|---|
| **Title** | Emails Migration |
| **URL** | `https://the-serene-lens-nuevo.onrender.com/api/cron/emails` |
| **Method** | POST |
| **Schedule** | Una sola ejecución manual (o diario si prefieres) |
| **Headers** | `Authorization: Bearer <tu_CRON_SECRET>` |

---

## Resumen de frecuencias

> `Cleanup Analysis Jobs` **no aparece en esta tabla**: su configuración está PROPUESTA y pendiente de activación — ver sección *Pendiente: Growth Engine — Cleanup Analysis Jobs*.

| Cron | Frecuencia | Método |
|---|---|---|
| Keep Alive | Cada 10 min | GET |
| Cleanup Notifications | Diario 3:00 | POST |
| Cleanup Trials | Diario 3:05 | POST |
| Cleanup Cache | Diario 3:10 | POST |
| Cleanup Rate Limit | Diario 3:15 | POST |
| Send Reminders | Diario 8:00 | GET |
| Weather Alert | Diario 9:00 | GET |
| UV Alerts | Diario 12:00 | GET |
| SEO Generator | Diario 4:00 | POST |
| Retention | Semanal (lun 3:20) | POST |
| Emails | One-off | POST |

## Notas

- Los horarios escalonados (3:00, 3:05, 3:10, 3:15) evitan picos de carga en la base de datos
- El `CRON_SECRET` debe ser el **mismo** que está configurado en las variables de entorno de Render
- En cron-job.org, los headers se agregan en la pestaña "Advanced" → "Add HTTP Header"
- El Keep Alive es el único verdaderamente crítico: sin él, Render free tier detiene el servidor después de 15 min sin actividad

---

## Pendiente: Growth Engine — Cleanup Analysis Jobs

> **STATUS: NOT VERIFIED / ACTIVATION PENDING**
> Este job **NO está verificado en cron-job.org** (no se comprobó su existencia ni estado — no hay sesión de lectura disponible).
> Todo lo que sigue es **configuración RECOMENDADA**, no confirmada.

### Identificación

| Campo | Valor propuesto |
|---|---|
| Nombre | `Growth Engine — Cleanup Analysis Jobs` |
| Endpoint | `/api/cron/cleanup-analysis-jobs` |
| Método | **POST** |
| Autenticación | `Authorization: Bearer <CRON_SECRET>` (nombre de variable; **el valor no se documenta aquí**) |
| Frecuencia recomendada | **Diaria** |
| Hora propuesta | **03:25 UTC** (propuesta; ver justificación abajo) |
| Timeout propuesto | **30 segundos** |
| Reintentos propuestos | **Máximo 3** en error/timeout |

La URL de producción sigue el mismo patrón de los jobs ya documentados en esta guía (host oficial del proyecto).

### Comportamiento real (verificado en `src/app/api/cron/cleanup-analysis-jobs/route.ts`)

Ejecuta **cuatro pasos, en este orden exacto**:

1. **Materialización** de trabajos `FAILED` con resultado persistido (usa `job.body` original para conservar `clientId`/`concerns`; nunca llama a IA).
2. **Reembolsos pendientes** de trabajos `FAILED` (`refundJobUsage`; si el reembolso no se confirma, el trabajo **se conserva**).
3. **Transición** de trabajos `PENDING` antiguos → `FAILED` condicional (`CLEANUP_ABANDONED`) con resolución de su cargo (o espera de materialización si conserva resultado).
4. **Eliminación segura** solo de trabajos que cumplen: `(COMPLETED ∨ FAILED con reembolso confirmado ∨ FAILED entregado)` **y** `(sin resultado ∨ con análisis ya vinculado)`.

**Retención**: `RETENTION_DAYS = 7` días. **Lote**: hasta `TAKE = 100` registros por paso.
**Dependencias**: solo PostgreSQL (sin Redis, sin IA, sin Telegram).
**Idempotencia**: transiciones condicionales (`WHERE status=…`), reembolsos con bandera transaccional y borrado por predicado → **re-ejecuciones o ejecuciones concurrentes no duplican materializaciones, reembolsos ni borran de más** (verificado con pruebas: doble ejecución →1 materialización; carrera cron+worker →1 fila).

### Respuestas HTTP

| Código | Cuándo |
|---|---|
| `200` | Ejecución correcta; cuerpo `{materialized, refunded, refundPending, abandoned, deleted, retentionDays}` |
| `401` | Sin `Authorization` válido o sin `CRON_SECRET` configurado (fail-closed) |
| `500` | Error global no controlado (cada paso tolera sus errores internos con log) |

### Colisión de horarios (análisis)

El bloque de mantenimiento existente ocupa las **3:00–3:20 UTC** (notifications3:00, trials3:05, cache3:10, rate-limit3:15, retention3:20 lunes) y **SEO a las4:00**. A las **03:00** colisionaría en el mismo minuto con `cleanup-notifications` (tablas **disjuntas**: no hay conflicto de datos, solo solape de carga). **Propuesta:03:25 UTC** — continúa el patrón escalonado del bloque, queda libre de SEO4:00 y evita el apilamiento. *(Horario PROPUESTO, no confirmado; no se modificó ningún job existente.)*

### Checklist de activación pendiente (posterior a la creación)

1. Job creado con el nombre exacto ·2. Job activado ·3. URL correcta ·4. Método `POST` ·5. Header `Authorization` correcto ·6. Frecuencia diaria a la hora aprobada ·7. Primera ejecución completada ·8. Resultado **HTTP200** ·9. Segunda ejecución sin duplicaciones ·10. Sin errores ni reembolsos duplicados en logs.

> El **worker interno de la cola NO sustituye a este cron**: ver `docs/QUEUE-WORKER.md`.
