# Runbook de Migración de Esquema a Producción — M3.5.21 (PREPARADO, NO EJECUTADO)

> **Estado: PREPARADO, NO EJECUTADO.** Este runbook se redactó sin conectarse
> a producción, sin ejecutar migraciones, `db push` ni SQL alguno. **Producción
> NO ha sido verificada**: hasta que una fase autorizada lo demuestre, su
> esquema real es **desconocido** para M3.5.21 (no se sustituye por inferencias).

##0. Contexto del método de migración del proyecto

- **No existe `prisma/migrations/`**: la historia de cambios vive en
  `prisma/patches/*.sql` (aditivos) + `prisma/schema.prisma`.
- README documenta el patrón: antes de cualquier `db push`, revisar el diff:
  `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`
  (un `DROP COLUMN` borra datos reales).
- Cambios de M3.5.21 **relevantes para BD**:
  1. `prisma/patches/20261123_analysis_jobs_additive.sql` — tabla `AnalysisJob`
     (aplicado en staging; **estado en producción: NO VERIFICADO**).
  2. `prisma/patches/20261124_servicekey_additive.sql` — tabla `ServiceKey`
     (aplicado en staging en una transacción; **estado en producción: NO VERIFICADO**).

##1. Identificación exacta del esquema actual (paso0, fase autorizada)

```bash
# Con credenciales de producción por canal autorizado (NUNCA en esta fase):
#1.1 Estado real
psql "$PROD_URL" -c '\dt' | sort > prod-tables.txt
psql "$PROD_URL" -c "SELECT tablename FROM pg_tables WHERE schemaname='public';" 
#1.2 ¿Tiene ya AnalysisJob / ServiceKey?
psql "$PROD_URL" -c "SELECT to_regclass('public.\"AnalysisJob\"') AS aj, to_regclass('public.\"ServiceKey\"') AS sk;"
#1.3 Diff esquema repo ↔ producción
npx prisma migrate diff --from-url "$PROD_URL" --to-schema prisma/schema.prisma --script > prod-vs-repo.sql
```
- [ ] Se sabe si `AnalysisJob` y `ServiceKey` existen en producción.
- [ ] `prod-vs-repo.sql` revisado **manualmente**: debe contener solo
      `CREATE TABLE`/`CREATE INDEX` aditivos (o estar vacío). **Cualquier
      `DROP`/`ALTER … DROP` → ALTO y detener.**
- [ ] Nº de tablas y versión de Postgres registradas.

##2. Backup verificado (prerequisito)

Seguir `docs/BACKUP-RESTORE.md` §2–§3 con `PROD_URL` (requiere autorización
específica de producción):
- [ ] `pg_dump` generado + `sha256` registrado + `gzip -t` OK.
- [ ] Dump contiene `ServiceKey`/`AnalysisJob` (si ya existen) o el estado previo completo.
- [ ] **Backup probado al menos una vez** (criterio `PRODUCTION READY`).

##3. Inspección del patch SQL

```bash
cat prisma/patches/20261124_servicekey_additive.sql
cat prisma/patches/20261123_analysis_jobs_additive.sql
```
- [ ] Solo operaciones **aditivas** (`CREATE TABLE IF NOT EXISTS`,
      `CREATE INDEX IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN IF NOT EXISTS`,
      FK `ON DELETE CASCADE`).
- [ ] Sin `DROP`, sin `TRUNCATE`, sin reescritura de filas existentes.
- [ ] Comentario con fecha/autor presentes (trazabilidad).

##4. Revisión del diff (obligatoria antes de tocar nada)

- Ejecutar el `migrate diff` del §1.3 y **guardarlo como artefacto de la fase**.
- [ ] Diferencias = exactamente lo que los2 patches aplican (más nada).
- [ ] Si difiere → reconciliar: ¿producción tiene cambios ajenos al repo?
      Detener y analizar (no forzar).

##5. Aplicación aditiva y transaccional (fase autorizada)

```bash
#5.1 Aplicar CADA patch en su propia transacción (como en staging)
psql "$PROD_URL" -v ON_ERROR_STOP=1 -1 -f prisma/patches/20261123_analysis_jobs_additive.sql
psql "$PROD_URL" -v ON_ERROR_STOP=1 -1 -f prisma/patches/20261124_servicekey_additive.sql
# -1 = psql envuelve todo en una transacción; ON_ERROR_STOP = aborta ante cualquier error
```
- [ ] Ejecutar en **ventana de mantenimiento** con la app que usa la BD (si
      hay escritor concurrente, revisar bloqueos).
- [ ] Registrar hora de inicio/fin y salida de cada psql.

##6. Validación Prisma y cliente

```bash
npx prisma validate                    # schema coherente
#6.1 el cliente regenerado reconoce los modelos (postinstall ya lo hace en deploy)
npx prisma generate                     # ya ejecutado en repo; en deploy corre postinstall
#6.2 verificación de índices y relaciones
psql "$PROD_URL" -c "\d \"ServiceKey\"" | grep -E "keyPrefix|userId|revokedAt|createdAt"
psql "$PROD_URL" -c "\d \"AnalysisJob\"" | grep -E "userId_idempotencyKey|status|leaseUntil"
psql "$PROD_URL" -c "SELECT count(*) FROM \"ServiceKey\";"   # esperado:0 al inicio
```
- [ ] `prisma validate` OK · cliente regenerado · índices/relaciones correctos ·
      `ServiceKey` con0 filas (sin claves emitidas aún).

##7. Pruebas posteriores al despliegue (verificación funcional)

- [ ] `npm test` (unit) y `npx tsc --noEmit` en el artefacto desplegado.
- [ ] Smoke de contrato: POST `/api/analyze` con sesión → `202`; `queue-status`
      → `200/404` correctos; guest → `200` síncrono.
- [ ] `queue-status`/`active` con sesión siguen igual (ServiceKey solo añade rama).
- [ ] Worker: logs `Analysis job queued`/`Queue job completed` fluyendo; sin
      picos de `Reaper: job terminal`.
- [ ] `cleanup-analysis-jobs` (si ya se activó) → `200` con conteos coherentes.
- [ ] Sin errores nuevos en Sentry durante la ventana de verificación.

##8. Observabilidad durante/tras la migración

- Vigilar: errores de BD (`serverError`/Sentry), edad de `PENDING`, leases
  vencidos, reembolsos pendientes (ver `docs/M3.5.21-FINAL-REPORT.md` §L).
- [ ] Ventana de vigilancia mínima: **24 h** con informe diario revisado.

##9. Criterios de rollback

- **Antes de aplicar**: cualquier hallazgo en §1/§3/§4 → no se aplica nada.
- **Durante**: error del psql con `ON_ERROR_STOP` → la transacción de ese
  patch queda abortada (rollback automático de ESE patch); el patch anterior
  (si completó) puede conservarse porque es aditivo e inerte sin código que lo
  use. Detener, diagnosticar, no reintentar a ciegas.
- **Tras aplicar**: los cambios son **aditivos e inertes** (ningún código
  actual exige `ServiceKey`/`AnalysisJob` para funcionar hasta el despliegue
  del código) → rollback real = desactivar el nuevo código (revert del deploy)
  y, solo si procede, `DROP TABLE` de las tablas nuevas en una fase posterior
  autorizada (**nunca** como parte automática de este runbook).
- **Datos**: con backups verificados (§2), la restauración se hace según
  `docs/BACKUP-RESTORE.md` (siempre sobre destinos nuevos).

##10. Verificación de que producción NO está verificada

Esta sección se cierra **solo** cuando una fase autorizada complete §1 con
evidencia (salidas de `psql` adjuntas al informe). Hasta entonces:

| Afirmación | Estado |
|---|---|
| Esquema de producción coincide con repo | **NO VERIFICADO** |
| Patches aplicados en producción | **NO VERIFICADO / NO EJECUTADO** |
| Backup de producción validado | **NO VERIFICADO / NO EJECUTADO** |
| Migración de M3.5.21 aplicada | **NO EJECUTADA** |
