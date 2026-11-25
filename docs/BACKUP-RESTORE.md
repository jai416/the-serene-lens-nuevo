# Backup y Restauración — Procedimiento PREPARADO (no ejecutado)

> **Estado: PROCEDIMIENTO PREPARADO — NO EJECUTADO.** No se creó ningún
> backup ni se restauró nada en M3.5.21-FINAL-CLOSE. No existe hoy una
> instancia aislada de restauración: ese paso queda **bloqueado** hasta
> autorización de infraestructura. Nunca restaurar sobre una base existente.

## 1. Inventario de mecanismos existentes (inspeccionado, no ejecutado)

| Mecanismo | Qué hay | Estado |
|---|---|---|
| `scripts/backup-db.sh` | `pg_dump --no-owner --no-acl \| gzip` a `backups/serene-lens-<ts>.sql.gz`; conserva los últimos7; **lee `DATABASE_URL` de `.env` si existe** | Existe — **no ejecutado** (leería `.env` y podría apuntar a producción) |
| Restauración | **No hay script** (`pg_restore` no presente en el repo) | Procedimiento manual (este documento) |
| Verificación de integridad | No automatizada | Manual (§3) |
| Prueba de restore real | — | **NO EJECUTADA — bloqueada** (sin instancia aislada autorizada) |

⚠️ Hallazgo: `backups/` **no está en `.gitignore`** → un dump generado
localmente podría commitearse accidentalmente. Corrección propuesta (pendiente
de autorización): añadir `backups/` a `.gitignore`.

## 2. Backup (cuando se autorice)

```bash
#2.1 Fijar el destino EXPLÍCITO (no heredar .env por accidente)
export DATABASE_URL="postgresql://<usuario>:<password>@<host>:<puerto>/<base>"
#2.2 Dump con checksum
OUT=backups/serene-lens-$(date +%Y%m%d_%H%M%S).sql.gz
pg_dump --no-owner --no-acl "$DATABASE_URL" | gzip > "$OUT"
sha256sum "$OUT" > "$OUT.sha256"
```
- Para **producción**: requiere autorización específica de producción
  (prohibido en esta fase). Para staging: autorización de operación en staging.
- No imprimir la URL con credenciales en ningún log o informe.

## 3. Verificación de integridad del backup

```bash
gzip -t "$OUT"                                   # gzip íntegro (exit0)
sha256sum -c "$OUT.sha256"                       # checksum coincide
zcat "$OUT" | grep -c "CREATE TABLE"             # nº de tablas (esperado:64 con ServiceKey según G1)
zcat "$OUT" | grep -q 'CREATE TABLE "ServiceKey"' && echo "ServiceKey incluida ✓"
zcat "$OUT" | grep -q 'CREATE TABLE "AnalysisJob"' && echo "AnalysisJob incluida ✓"
zcat "$OUT" | tail -5                            # termina limpio (COMMIT / sin truncar)
ls -lh "$OUT"                                    # tamaño coherente (>0)
```
**Criterio**: todos los checks en verde; si alguno falla → el backup NO es
válido y debe regenerarse antes de confiar en él.

## 4. Restauración en instancia AISLADA

> **Bloqueo**: no existe instancia aislada preparada y crearla es
> infraestructura nueva → requiere autorización. **Nunca** restaurar sobre
> `growth_engine_staging`, una copia existente ni producción.

```bash
#4.1 (requiere autorización) instancia aislada, p. ej. PostgreSQL efímero en contenedor:
# docker run --rm -d -p 5499:5432 --name restore-check postgres:16
#   (nada de puertos5432/5433 existentes; sin tocar datos reales)

#4.2 Restaurar el SQL plano en la base NUEVA de esa instancia
gunzip -c "$OUT" | psql "postgresql://<usuario>:<password>@127.0.0.1:5499/postgres" \
  -v ON_ERROR_STOP=1 -c 'CREATE DATABASE restore_check;'   # primero crear la BD destino
gunzip -c "$OUT" | psql "postgresql://<usuario>:<password>@127.0.0.1:5499/restore_check" \
  -v ON_ERROR_STOP=1
```
Reglas: base destino **siempre nueva**; si la restauración parcial falla →
descartar la instancia completa (no "arreglar" encima).

## 5. Validación de esquema

```sql
--5.1 recuento y nombres de tablas (esperado:64)
SELECT count(*) FROM information_schema.tables WHERE table_schema='public';
--5.2 ServiceKey completo
SELECT column_name FROM information_schema.columns WHERE table_name='ServiceKey' ORDER BY ordinal_position;
--5.3 AnalysisJob: índice único de idempotencia
SELECT indexname FROM pg_indexes WHERE tablename='AnalysisJob';
```
- [ ]64 tablas · `ServiceKey` con12 columnas + relación `userId` ·
      índice único `(userId, idempotencyKey)` en `AnalysisJob`.
- [ ] `DATABASE_URL=<url_aislada> npx prisma validate` (solo lectura).
- [ ] `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`
      contra la base restaurada → **sin diferencias** (o diferencias explicadas).

## 6. Validación de datos y de la cola

```sql
--6.1 recuentos por tabla crítica (comparar con el origen ANTES de restaurar)
SELECT (SELECT count(*) FROM "User") AS users,
       (SELECT count(*) FROM "AnalysisJob") AS jobs,
       (SELECT count(*) FROM "SkinAnalysis") AS analyses,
       (SELECT count(*) FROM "UsageTracking") AS usage,
       (SELECT count(*) FROM "ServiceKey") AS service_keys;

--6.2 estados de la cola sin huérfanos
SELECT status, count(*) FROM "AnalysisJob" GROUP BY status;
SELECT count(*) FROM "AnalysisJob" WHERE status='PROCESSING' AND "leaseUntil" < now();  -- leases vencidos

--6.3 integridad referencial básica
SELECT count(*) FROM "AnalysisJob" j LEFT JOIN "User" u ON u.id=j."userId" WHERE u.id IS NULL;  --0
SELECT count(*) FROM "SkinAnalysis" a LEFT JOIN "AnalysisJob" j ON j.id=a."jobId" WHERE a."jobId" IS NOT NULL AND j.id IS NULL;  --0
```
- [ ] Recuentos idénticos origen↔restauración.
- [ ]0 jobs con usuario fantasma ·0 análisis con job fantasma.
- [ ] Estado de cola plausible (sin `PROCESSING` con lease vencido si el
      origen no los tenía).

## 7. Recuperación de la cola tras restaurar

1. **No** arrancar el worker ni el cron contra la base restaurada en un
   entorno que no sea de prueba controlada.
2. Revisar `PROCESSING` con `leaseUntil` vencido → comportamiento esperado al
   arrancar el worker: `REQUEUE` (si la IA no empezó) o `FAILED` +
   `UNCERTAIN_DELIVERY` con reembolso (si empezó). **Verificar que ocurre**
   antes de dar por buena la restauración.
3. Confirmar que los reembolsos `FAILED` ya reembolsados **no** se reembolsan
   dos veces (`sweepRefunds` usa bandera transaccional — comprobarlo en datos).
4. Probar un `GET queue-status` sobre un job `COMPLETED` conocido → `200` con
   `result` parseable.

## 8. Verificación de resultados y estados

- [ ] Un job `COMPLETED` del backup → `queue-status` devuelve `analysisId` y `result` completos.
- [ ] `SkinAnalysis` materializada coincide con el `result` del job (métricas, forma canónica v2).
- [ ] Un job `FAILED` conserva mensaje **sanitizado** (sin texto interno).
- [ ] Un `ServiceKey` (si lo hubiera) tiene `keyHash` con formato `salt:hash` y **ninguna** clave en claro en toda la restauración:
  `zcat "$OUT" | grep -c "gsk_v1_"` → **0** (solo prefijos, si acaso).

## 9. Criterio de aprobación y bloqueos

**APROBADO** = §3 íntegro + §5 en verde + §6 en verde + §7 verificada + §8 en verde.
**Bloqueo actual**: falta autorización para crear la instancia aislada (§4.1)
y para cualquier backup real (§2). Hasta entonces: **NO EJECUTADO**.
