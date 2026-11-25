# Worker interno de la cola durable (Growth Engine)

> Fuente técnica de verdad: `src/lib/queue.ts`. Este documento describe el
> comportamiento **real del código actual**; no es una configuración pendiente.

## Qué es

Un **worker en proceso** de la aplicación (Next.js/Node) que mantiene operativa
la cola durable de análisis (`AnalysisJob`) mientras la aplicación está viva.
No es un cron externo y no se configura en cron-job.org.

## Ciclo de vida

| Aspecto | Valor (verificado en código) |
|---|---|
| Intervalo | `POLL_INTERVAL_MS = 3000` ms (`queue.ts:47`) |
| Inicialización | `startPolling()` con protección contra doble inicio: `if (this.interval) return` (`queue.ts:548`) |
| Condición de arranque | **Solo `NODE_ENV === "production"`** (`queue.ts:574`) — en dev/test/staging **no corre** |
| Secuencia de cada tick | `sweepRefunds → recoverStale → claimAvailable` (`queue.ts:539-541`) |
| Manejo de errores | El tick completo va en `try/catch`: un error en un paso **omite los siguientes hasta el siguiente tick (3 s)**; el error queda en logs |

## Responsabilidades de cada paso

1. **`sweepRefunds`** — recupera reembolsos pendientes: trabajos `FAILED` sin
   bandera, sin análisis y **sin resultado pendiente de materialización**.
   (N2: `FAILED+result` se materializa primero, nunca se reembolsa.)
2. **`recoverStale`** — recupera **leases expirados** (nunca trabajos vivos):
   - sin IA iniciada → `REQUEUE` con `attempts + 1` (recuperación acotada;
     con `MAX_ATTEMPTS` llega a `FAILED` + `RECOVERY_LIMIT` + reembolso);
   - con IA iniciada → `FAILED` + `UNCERTAIN_DELIVERY` + reembolso
     (sin reintento ciego al proveedor).
3. **`claimAvailable`** — reclama trabajos `PENDING` con `UPDATE` condicional
   (`PENDING → PROCESSING` + `leaseUntil = now + 5 min`): **solo un worker
   gana cada job**. Durante la ejecución, un heartbeat (30 s) renueva el lease.

## Advertencias operativas

- **El intervalo de3 s no es una garantía de disponibilidad permanente**: el
  worker depende de que el **proceso esté vivo**. Si Render duerme o el proceso
  se reinicia, el tick se detiene hasta que vuelva (el cron *Keep Alive* reduce
  estos episodios).
- **Los trabajos son duraderos en PostgreSQL**: un reinicio del proceso **no
  pierde trabajos**. Al volver, el tick reclama los `PENDING` y el reaper
  recupera por lease los `PROCESSING` huérfanos. No confundir reinicio con
  pérdida.
- **Un error en un paso puede impedir los siguientes durante ese tick** (el
  `try/catch` envuelve la secuencia); el siguiente tick lo reintentará, pero un
  **error persistente solo es visible en logs** — requiere observabilidad
  adicional (alertas) fuera del alcance de este documento.
- **El worker NO reemplaza `cleanup-analysis-jobs`**: la retención de
  trabajos/fotos (>7 días), la materialización de `FAILED+result` y el retiro
  de `PENDING` antiguos **dependen exclusivamente de ese cron externo**
  (ver `CRON-SETUP.md`, sección pendiente).

## Relación con los crons

| Función | Cubierta por el worker (interno) | Cubierta por cron externo |
|---|---|---|
| Reclamo de trabajos `PENDING` | ✅ (cada3 s) | — |
| Recuperación por lease (reaper) | ✅ | — |
| Barrido de reembolsos de `FAILED` | ✅ | ✅ redundante en `cleanup-analysis-jobs` paso1 |
| Materialización de `FAILED+result` | ❌ | ✅ `cleanup-analysis-jobs` paso0 |
| Retención >7 días (borrado) | ❌ | ✅ `cleanup-analysis-jobs` paso3 |
| Retiro de `PENDING` >7 días | ❌ | ✅ `cleanup-analysis-jobs` paso2 |
| Limpieza global de caché | ❌ | ✅ `cleanup-cache` |
