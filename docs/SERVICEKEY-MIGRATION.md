# Esquema de producción (Supabase) — estado verificado y SQL de seguridad

**Fecha de verificación:** 2026-12-13 · **Nada se aplicó** (los SQL son idempotentes y hoy serían no-op).

Este repo **no usa `prisma/migrations/`**: el flujo habitual es `prisma db push`
(ver `package.json` → `db:push`). Aquí quedan dos scripts SQL **aditivos e
idempotentes** que sirven de red de seguridad para entornos nuevos (staging,
local, un servidor nuevo) y como documentación ejecutable del esquema que el
código exige.

## ⚠️ Corrección importante: NO hay drift en producción

Una versión anterior de este documento afirmó que producción estaba 10 columnas
por detrás y que **la cola de análisis estaba rota** (`42703 column does not
exist`). **Era un falso positivo**: el `migrate diff` que lo originó se ejecutó
contra una base de datos que **no era la de producción**.

Verificado el **2026-12-13** contra la BD real de producción (Supabase,
`postgres.ehpfjxjjgkvzafkeuixc`, región `us-east-2`), por tres vías
independientes:

| Comprobación | Resultado |
| --- | --- |
| `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` | **Salida vacía** ⇒ "already in sync" |
| Tablas en `public` vs modelos en `prisma/schema.prisma` | **63 = 63** ⇒ paridad exacta |
| `AnalysisJob` en `information_schema.columns` | **Ya tiene las 7 columnas**: `aiStartedAt`, `analysisId`, `clientId`, `idempotencyKey`, `leaseUntil`, `photosHash`, `quotaRefundedAt` |
| `ServiceKey` | **Ya existe** (12 columnas) |
| `SkinAnalysis.jobId`, `UsageTracking.jobId` | **Ya existen** |

⇒ **En producción estos SQL no hacen falta.** No hay nada que aplicar.

## Por qué `AnalysisJob` tiene 0 filas (no es un problema de esquema)

El estado real de la BD de producción (2026-12-13):

| Tabla | Filas | Última |
| --- | --- | --- |
| `User` | 9 | — |
| `Payment` | 1 (`pending`), 0 `completed` | — |
| `Subscription` | 0 | — |
| `AnalysisJob` | **0** | — |
| `SkinAnalysis` | 3 | 2026-11-22 |
| `UsageTracking` | 10 | 2026-11-22 |

La cola durable (`src/lib/queue.ts`, con `claimAvailable` + lease atómico)
entró en `main` el **2026-11-25**. Como el **último análisis se pidió el
2026-11-22** y desde entonces no ha entrado trabajo (9 usuarios, 0 sesiones
activas), no hay jobs en cola. **No hay error 42703**: el worker existe y
funciona; simplemente no ha entrado nada que procesar.

El cuello de botella real es de **tráfico**, no de esquema.

## Ficheros

| Fichero | Contenido | Efecto hoy en PROD |
| --- | --- | --- |
| `prisma/sql/2026-12-13-servicekey.sql` | Tabla `ServiceKey` + 4 índices + FK | **No-op** (ya existe) |
| `prisma/sql/2026-12-13-schema-drift-completo.sql` | Lo anterior + las 7 columnas de `AnalysisJob` + `jobId` de `SkinAnalysis`/`UsageTracking` + sus índices | **No-op** (ya existe todo) |

Ambos son idempotentes (`IF NOT EXISTS` + guarda de FK) ⇒ se pueden ejecutar
las veces que haga falta sin riesgo.

## Cómo aplicarlos (solo si algún día hay que hacerlo)

Opción A — desde tu máquina, con `DATABASE_URL` apuntando a ese entorno:

```bash
npx prisma db execute --file=prisma/sql/2026-12-13-schema-drift-completo.sql --schema=prisma/schema.prisma
```

Opción B — pegar el contenido del `.sql` en el **SQL Editor de Supabase**.

> ⚠️ Contexto de red: desde esta máquina el pooler de Supabase en el puerto
> **5432 (session mode) no completa el handshake**; el **6543 (transaction
> mode)** sí funciona. Para `migrate diff` / `prisma db execute` hay que
> exportar un `DATABASE_URL` **sin** `?pgbouncer=true` y con **puerto 6543**.

## Cómo volver a verificarlo (en 30 segundos)

```bash
# 1) el veredicto de Prisma (vacío ⇒ ya está en sincronía)
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script

# 2) paridad de tablas (deben coincidir)
psql -tAc "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'"
grep -c "^model " prisma/schema.prisma
```

## Revertir

```sql
DROP TABLE IF EXISTS "ServiceKey";   -- (CASCADE si hubiera FKs dependientes)
```

Las columnas añadidas por el SQL de drift son nullable ⇒ se pueden dejar
(son inocuas) o quitar una a una con `ALTER TABLE ... DROP COLUMN` (con el
riesgo de perder datos si alguien ya las usó; **no recomendado**).
