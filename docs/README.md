# `docs/` — índice de documentación técnica

> Índice verificado contra el contenido de los ficheros el **2026-12-22** (base `origin/main` = `8d839ff`). Añadidos en main desde 1da0237: `docs/RUNBOOKS.md` y `ESTADO.md` (raíz).
> Los documentos de fase (M3.5.x) son **informes históricos**: describen lo que se ejecutó en esa fase y
> **no** reflejan el estado actual del código. Para el estado actual, manda el código (ver `README.md`).

## Cómo leer esta carpeta

| Tipo de documento | Qué esperar |
|-------------------|-------------|
| **Referencia de código** (`QUEUE-WORKER`, `API-ANALYZE`, `SERVICE-KEY`, `ADMIN-PANEL`, `VALIDATOR-ROLE`) | Describe el comportamiento **actual** del código. Si algo no cuadra con el código, el código gana. |
| **Runbook / procedimiento** (`PRODUCTION-MIGRATION`, `BACKUP-RESTORE`, `MANUAL-QA`, `CRON-SETUP` en la raíz) | Procedimientos **preparados**. Revisa la cabecera: varios están marcados explícitamente como *NO ejecutados*. |
| **Informe de auditoría** (`SEO-GEO-AUDIT`, `PERFORMANCE-TTFB`, `CAMPAIGN-...`, `AUDIT-ai-growth-engine`) | Foto de un momento concreto, con fecha. Las cifras citadas son las de ese día. |
| **Informe de fase** (`M3.5.21-CLOSURE`, `M3.5.21-FINAL-REPORT`, `M3.5.23-G6-...`) | Cierre de una fase del Growth Engine: estado, resultados de las pruebas y pendientes de aquel momento. |

## Referencia del producto

| Documento | Contenido |
|-----------|-----------|
| [`ADMIN-PANEL.md`](ADMIN-PANEL.md) | Panel `/admin`: 15 páginas, 31 endpoints, seguridad, flujo de transferencias |
| [`VALIDATOR-ROLE.md`](VALIDATOR-ROLE.md) | Rol VALIDADOR del bot: autenticación, comandos, flujo de pago en CUP |
| [`QUEUE-WORKER.md`](QUEUE-WORKER.md) | Worker en proceso de la cola durable: ciclo de vida, coberturas y límites |
| [`API-ANALYZE.md`](API-ANALYZE.md) | Contrato asíncrono de `POST /api/analyze` (202 + `jobId`), estados y compatibilidad |
| [`SERVICE-KEY.md`](SERVICE-KEY.md) | ServiceKey: formato `gsk_v1_…`, scopes, matriz de permisos y administración |
| [`SERVICEKEY-MIGRATION.md`](SERVICEKEY-MIGRATION.md) | Estado verificado del esquema de producción + SQL de seguridad idempotente |

## Growth Engine (editorial, tendencias, visuales)

| Documento | Contenido |
|-----------|-----------|
| [`EDITORIAL_SCORING.md`](EDITORIAL_SCORING.md) | E3 — priorización de oportunidades editoriales (determinista, sin LLM) |
| [`EDITORIAL_BRIEF.md`](EDITORIAL_BRIEF.md) | E4 — brief estructurado a partir de una oportunidad puntuada |
| [`EDITORIAL_GENERATION.md`](EDITORIAL_GENERATION.md) | E5 — generación de contenido por plataforma, con validación de seguridad científica |
| [`EVIDENCE_FIRST.md`](EVIDENCE_FIRST.md) | M3.5.5 — pipeline de generación trazable sobre un registro cerrado de evidencia |
| [`SCORING.md`](SCORING.md) | M2.1 — Trend Intelligence: factores, pesos y salidas |
| [`CRON-TRENDS.md`](CRON-TRENDS.md) | Cron del recolector de tendencias: endpoint, allowlist anti-SSRF y fuentes |
| [`AUDIT-ai-growth-engine.md`](AUDIT-ai-growth-engine.md) | **Auditoría original** (propuesta, "NO implementado aún"). Hoy buena parte ya existe: ver la sección *Growth Engine — qué está implementado* de `AGENTS.md` |

> El motor de producción visual (`src/lib/visual/`, M3.5.31) se documenta en `AGENTS.md`; su CLI es
> `npm run produce:visuals`.

## Operación y runbooks

| Documento | Contenido |
|-----------|-----------|
| [`PRODUCTION-MIGRATION.md`](PRODUCTION-MIGRATION.md) | Runbook de migración de esquema a producción — **preparado, no ejecutado** |
| [`BACKUP-RESTORE.md`](BACKUP-RESTORE.md) | Backup, verificación de integridad y restauración en instancia aislada — **preparado, no ejecutado** |
| [`MANUAL-QA.md`](MANUAL-QA.md) | Checklist de QA manual de interfaz para staging — **preparada, no ejecutada** |

## Informes con fecha

| Documento | Contenido |
|-----------|-----------|
| [`SEO-GEO-AUDIT-2026-12.md`](SEO-GEO-AUDIT-2026-12.md) | Auditoría SEO/GEO de producción (2026-12-12) y 5 fixes locales |
| [`PERFORMANCE-TTFB-2026-12.md`](PERFORMANCE-TTFB-2026-12.md) | TTFB y caché de las rutas públicas (2026-12-12) |
| [`CAMPAIGN-PRIMEROS-CLIENTES-2026-12.md`](CAMPAIGN-PRIMEROS-CLIENTES-2026-12.md) | Plan de campaña para los primeros 10 clientes de pago (2026-12-12) |

## Cierres de fase (histórico)

| Documento | Contenido |
|-----------|-----------|
| [`M3.5.21-CLOSURE.md`](M3.5.21-CLOSURE.md) | Consolidación M3.5.21: arquitectura (cola, caché, analysis jobs), resultados por fase |
| [`M3.5.21-FINAL-REPORT.md`](M3.5.21-FINAL-REPORT.md) | Informe final A–Q de M3.5.21-FINAL-CLOSE: estado, plan de commits, veredicto |
| [`M3.5.23-G6-POSTGRES-INTEGRATION.md`](M3.5.23-G6-POSTGRES-INTEGRATION.md) | Validación de integración PostgreSQL de ServiceKey contra una base desechable |

## Documentos de la raíz del repo

| Documento | Contenido |
|-----------|-----------|
| [`../README.md`](../README.md) | Documentación oficial: stack, planes, variables, comandos, crons, estructura |
| [`../AGENTS.md`](../AGENTS.md) | Contrato del repo para agentes: decisiones, hallazgos y estado real |
| [`../DOC-payments.md`](../DOC-payments.md) | Pasarelas, precios, idempotencia y troubleshooting de pagos |
| [`../CRON-SETUP.md`](../CRON-SETUP.md) | Configuración de los crons (cron-job.org, GitHub Actions, cron nativo de Render) |
| [`../.operator-shared/operator.md`](../.operator-shared/operator.md) | Reglas compartidas: código, pagos, gates y despliegue |
| [`../.opencode/anchor.md`](../.opencode/anchor.md) | Contexto del proyecto para el agente |

## Material no versionado

| Ruta | Estado |
|------|--------|
| `DOC-admin.md` (raíz) | **No versionado** (`.gitignore`). Su contenido está en [`ADMIN-PANEL.md`](ADMIN-PANEL.md) |
| `DOC-validator.md` (raíz) | **No versionado** (`.gitignore`). Su contenido está en [`VALIDATOR-ROLE.md`](VALIDATOR-ROLE.md) |
| `.opencode/reports/*.md` | Informes de trabajo de sesiones concretas (versionados, pero histórica) |
| `data/` | Artefactos de custodia editorial y producción visual (nunca versionado) |

## Convenciones

- **Idioma**: español, conciso, tablas markdown, sin lenguaje de marketing.
- **Cifras**: solo las verificables en el código (`src/lib/pricing.ts`, `prisma/schema.prisma`,
  `src/app/api/**`) o medidas explícitamente en una ejecución con fecha.
- **Si el código y un documento discrepan**, manda el código y **se corrige el documento en el mismo cambio**
  (ver `.operator-shared/operator.md`).
- Cada documento corregido anota al final **qué cambió**.
