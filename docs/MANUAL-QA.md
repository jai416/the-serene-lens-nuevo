# QA Manual de Interfaz — Growth Engine (M3.5.21)

> Checklist **reproducible para staging**. Preparada en M3.5.21-FINAL-CLOSE;
> **NO ejecutada** (no se desplegó staging en esta fase). Cada paso indica el
> criterio de aceptación. Ejecutar solo cuando el código de M3.5.21 esté
> desplegado en un entorno de pruebas autorizado.

## Precondiciones

- [ ] Entorno de staging con el código actual de M3.5.21 (no producción).
- [ ] Usuario de prueba con plan FREE y otro con plan de esteticista.
- [ ] Dos navegadores/perfiles (aislamiento entre usuarios).
- [ ] Abiertas las DevTools (pestaña Network) para observar polling y códigos.
- [ ] **ServiceKey: ninguna de estas pruebas requiere claves** — la UI normal
      nunca debe mostrar, pedir ni almacenar `gsk_v1_…` (si aparece en
      localStorage/cookies/red de la UI → **FALLA**, reportar).

## A. Flujo principal autenticado (sesión)

| # | Paso | Esperado | Aceptación |
|---|---|---|---|
| A1 | Login con usuario FREE | Sesión estable | Sin errores en consola |
| A2 | Subir1+ fotos y enviar análisis | **HTTP `202`** con `jobId` (nunca `200` con análisis ya creado) | `success:true`, `jobId` presente |
| A3 | Observar la pantalla de estado | `GET /api/analyze/queue-status?jobId=…` cada **~2,5 s** | Sin errores4xx/5xx en el polling |
| A4 | Esperar a `COMPLETED` | Resultado mostrado (`analysis.id`),6 categorías, `resumenGeneral` real | Sin "No determinada /0 categorías" |
| A5 | Volver a `/analysis` (recarga) | `GET /api/analyze/active` restaura el trabajo reciente | Se navega al resultado sin re-llamar a IA |
| A6 | Cerrar y reabrir la pestaña | Igual que A5 (ventana de30 min) | `200` con el job o `404` limpio si no hay recientes |

## B. Idempotencia, dedupe y límites

| # | Paso | Esperado | Aceptación |
|---|---|---|---|
| B1 | Reenviar el mismo formulario con la misma `Idempotency-Key` | **Mismo `jobId`**, `deduped:true` | Sin segundo trabajo ni doble cobro (mirar Usage en BD si procede) |
| B2 | Cambiar fotos conservando la clave | **`409 Conflict`** | Mensaje de conflicto de clave |
| B3 | Enviar3 análisis el mismo día (FREE) | Tercero → **`429`** (límite diario) | La cola no lo salta |
| B4 | Envíos rápidos >5/min (misma sesión+IP) | **`400`** "Demasiadas solicitudes…" | Rate limit visible |

## C. Errores y recuperación

| # | Paso | Esperado | Aceptación |
|---|---|---|---|
| C1 | Fallo transitorio de IA/red (si es provocable) | Job **reintentado** (hasta3 intentos) sin perder la UI | Polling continúa; luego `COMPLETED` o `FAILED` |
| C2 | Fallo terminal | Estado `FAILED` con mensaje **sanitizado** (sin texto interno de proveedor/BD) | **Reembolso** emitido (el contador de cuota no queda descontado) |
| C3 | Trabajo abandonado (server caído, si es provocable) | Recuperación por lease → `REQUEUE` o `FAILED (UNCERTAIN_DELIVERY)` + reembolso | Sin trabajos colgados en `PROCESSING` para siempre |
| C4 | Trabajo `FAILED` con resultado (raro) | Se materializa en `/analysis/results/[id]` **sin** reembolso doble | `docs/QUEUE-WORKER.md` §reembolsos |

## D. Aislamiento entre usuarios (IDOR)

| # | Paso | Esperado | Aceptación |
|---|---|---|---|
| D1 | Usuario B abre el `jobId` de A en `queue-status` | **`404` idéntico** al de un job inexistente | Respuestas byte a byte comparables (sin enumeración) |
| D2 | Usuario B llama a `active` | Solo **sus** trabajos | Nunca datos de A |
| D3 | Usuario A con clientId de B (`POST`) | **`400`** "no pertenece a este usuario" | Sin inyección de propiedad |
| D4 | (API, no UI) `?userId=` ajeno en `queue-status` | Ignorado; dueño = el de la sesión | — |

## E. Guest

| # | Paso | Esperado | Aceptación |
|---|---|---|---|
| E1 | Anónimo envía análisis | **`200` síncrono** con `{data:{guest:true, result}}` | Sin `jobId`, sin cola |
| E2 | Segundo intento mismo día (misma IP) | **`429`** con mensaje de registro | — |
| E3 | En `queue-status`/`active` sin sesión | **`401`** | Guest sin acceso a lectura |

## F. Checklist de regresión de seguridad

- [ ] Ninguna respuesta expone `Authorization`, `gsk_v1_…`, `keyHash` ni salt.
- [ ] No aparecen trabajos de otros usuarios en ninguna lista.
- [ ] El error terminal no filtra texto interno (`safeJobError`).
- [ ] La UI no guarda credenciales en `localStorage`/`sessionStorage`/cookies.
- [ ] `GET /api/analysis/[id]` sigue exigiendo sesión (fuera de ServiceKey, G4).

## Criterio global de aprobación

**APROBADO** si: A1–A6, B1–B4, D1–D4, E1–E3 en verde; C1–C3 observados (o
justificadamente no provocables) sin evidencia de pérdida de datos ni doble
cobro; F sin hallazgos. Cualquier FALLA → reporte con paso, captura, código
HTTP y `jobId`.
