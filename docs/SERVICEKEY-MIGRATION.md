# Migraciones de esquema pendientes en producción (Supabase)

**Fecha:** 2026-12-13 · **Autor:** pendiente de aprobación del usuario (no se aplicó nada).

Este repo **no usa `prisma/migrations/`**: el flujo habitual es `prisma db push`
(ver `package.json` → `db:push`). Pero `prisma db push` aplica **todo** el
schema de golpe, y en producción hay **drift real** ⇒ por eso aquí van SQL
aditivos explícitos, aplicables uno a uno y auditables.

## Qué falta en producción (medido, no supuesto)

`npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`
(compara la BD real contra `prisma/schema.prisma`) devuelve:

| Tabla | Falta |
| --- | --- |
| `AnalysisJob` | `aiStartedAt`, `analysisId`, `clientId`, `idempotencyKey`, `leaseUntil`, `photosHash`, `quotaRefundedAt` + 3 índices |
| `SkinAnalysis` | `jobId` (+ índice único) |
| `UsageTracking` | `jobId` (+ índice) |
| `ServiceKey` | la tabla completa (+ 4 índices + FK) |

### Por qué esto es urgente (no solo "ServiceKey")

`src/lib/queue.ts` escribe **siempre** `photosHash`, `idempotencyKey` y `clientId`
al crear un job, y `checkAndDeductUsage()` escribe `jobId` en `UsageTracking`.
Como esas columnas no existen en producción, **todo INSERT de la cola falla**
con `42703 column ... does not exist`.

Estado observado en producción (2026-12-13):

- `AnalysisJob`: **0 filas** (nunca se ha encolado un job con éxito).
- `SkinAnalysis`: 3 filas, la última del **2026-11-23**.
- `UsageTracking`: 10 filas, la última del **2026-11-23**.
- `/api/health` → `queue: {pending:0, processing:0, completed:0, failed:0}`.

Es decir: **el último análisis que se guardó fue hace 3 semanas**; desde entonces
la cola no deja pasar ni un job.

## Ficheros

| Fichero | Contenido |
| --- | --- |
| `prisma/sql/2026-12-13-servicekey.sql` | Solo la tabla `ServiceKey` (lo pedido en la fase 3). Aditiva e idempotente. |
| `prisma/sql/2026-12-13-schema-drift-completo.sql` | El drift completo: las 10 columnas + sus índices + `ServiceKey`. Aditivo e idempotente. |

## Comando exacto

Desde la raíz del repo (`/home/jai/theserene`), con `DATABASE_URL` apuntando a
producción (en Render está en *Environment*, no en el repo):

```sh
# Opción A — solo ServiceKey (no desbloquea la cola de análisis)
npx prisma db execute --file=prisma/sql/2026-12-13-servicekey.sql

# Opción B — drift completo (RECOMENDADA: desbloquea la cola + crea ServiceKey)
npx prisma db execute --file=prisma/sql/2026-12-13-schema-drift-completo.sql
```

Desde el **SQL Editor de Supabase** (dashboard) funciona igual: pegar el
contenido del `.sql` y pulsar *Run*. Es la vía recomendada si no quieres que
la máquina tenga acceso de escritura a la BD.

> ⚠️ `prisma db execute` lee el datasource de `prisma.config.ts`
> (`env("DATABASE_URL")`). Comprueba a qué base apunta antes de ejecutar.
> **Este repo NO tiene `DIRECT_URL`** ⇒ la URL con pooler es la única opción;
> si el pooler bloquea el DDL, usa el SQL Editor de Supabase.

## Verificar (después de aplicar)

```sh
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
# Esperado: "The database is already in sync with the Prisma schema." (sin SQL)
```

```sql
-- en Supabase
SELECT table_name FROM information_schema.tables
 WHERE table_schema='public' AND table_name='ServiceKey';
-- y las columnas nuevas de AnalysisJob / SkinAnalysis / UsageTracking
```

## Revertir

```sql
-- ServiceKey
DROP TABLE IF EXISTS "ServiceKey";
-- columnas nuevas (las columnas son nullable: borrarlas no pierde datos,
-- pero sí los índices únicos que dependan de ellas)
ALTER TABLE "AnalysisJob" DROP COLUMN IF EXISTS "photosHash";
ALTER TABLE "SkinAnalysis" DROP COLUMN IF EXISTS "jobId";
ALTER TABLE "UsageTracking" DROP COLUMN IF EXISTS "jobId";
```

## Nota sobre `prisma db push`

Después de aplicar el SQL, la siguiente vez que alguien ejecute `prisma db push`
**no debe propose ningún cambio** (el drift queda a cero). Si propusiera algo,
significa que el SQL no coincide exactamente con lo que Prisma espera: vuelve a
`migrate diff` y compara.
