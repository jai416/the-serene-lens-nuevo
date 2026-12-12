# Auditoría SEO/GEO — The Serene Lens (producción)

**Fecha:** 2026-12-12 · **Objetivo audited:** `https://the-serene-lens-nuevo.onrender.com` (Render + Cloudflare)
**Método:** solo lectura (curl a la producción, inspección del código y de la BD real vía dbhub). **Ningún cambio en producción.**
**Rama:** `docs/crecimiento-2026-12` (este informe + 5 fixes localmente aplicados, sin desplegar).

---

## Resumen ejecutivo

| # | Hallazgo | Severidad | Impacto | Estado |
|---|---|---|---|---|
| 1 | Microsoft Clarity bloqueado por la CSP (`www.clarity.ms` permitido, pero el script real se sirve desde `scripts.clarity.ms` y el píxel desde `c.clarity.ms`) | **ALTA** | La analítica de comportamiento **no carga en producción** → datos de sesión y embudo inexistentes | ✅ **Corregido** en esta rama |
| 2 | `/pricing` servía el mismo `<title>`/`<description>` que la home | ALTA | Duplicado en la página comercial de mayor prioridad (0.9 en el sitemap) | ✅ **Corregido** (`src/app/pricing/layout.tsx`) |
| 3 | `/llms.txt` → 404 | ALTA (GEO) | Los asistentes de IA no tienen un punto de entrada con datos estructurados del producto | ✅ **Corregido** (`public/llms.txt`) |
| 4 | `robots.txt` sin directivas para rastreadores de IA | MEDIA | Los bots de búsqueda/citación heredan reglas genéricas; los de entrenamiento no se excluyen | ✅ **Corregido** (`src/app/robots.ts`) |
| 5 | `sitemap.xml`: `lastmod` de todas las páginas estáticas = fecha del servidor (cambio diario falso) + **64 entradas duplicadas** de `/guides` | MEDIA | Desperdicio de presupuesto de rastreo y señal de contenido no veraz | ✅ **Corregido** (`src/app/sitemap.ts`) |
| 6 | Sin `hreflang` (app ES/EN con locale autodetectado en cliente → una sola URL) | MEDIA | SEO bilingüe inexistente; los buscadores indexan una sola versión | ⏳ Propuesto |
| 7 | JSON-LD incompleto: falta `SoftwareApplication` (con `offers`), `FAQPage` y `BreadcrumbList` | MEDIA | Menos contexto estructurado para buscadores y para LLMs | ⏳ Propuesto |
| 8 | Sin feed RSS | BAJA | Canal de suscripción y de descubrimiento para blogs | ⏳ Propuesto |
| 9 | TTFB 1,7–4,1 s (home 3,76 s; /blog 4,05 s) | MEDIA | Riesgo de LCP/LCV; el `cache-control: s-maxage=31536000` no se aplica a HTML con datos de sesión | ⏳ Propuesto |
| 10 | `aggregateRating` inexistente | — | **No se añade**: hay 0 reseñas reales y el proyecto prohibe inventar señales | ✔ Decisión consciente |

---

## 1. Accesibilidad y rendimiento

- `cache-control: s-maxage=31536000` en las respuestas HTML (1 año). Con `dynamic = "force-dynamic"` en rutas, esta directiva es engañosa y puede cachear HTML con estado de sesión.
- `server: cloudflare` delante de Render; no hay compresión Brotli/zstd verificable en la respuesta muestreada.
- TTFB medido (3 muestras por ruta): home 3,76 s · `/blog` 4,05 s · `/pricing` ~2 s · `/api/health` 25 s en dev (en prod <1 s).
- Sin datos de campo de Core Web Vitals (no hay `web-vitals` instrumentado): no se puede afirmar LCP real.

## 2. Metadata y contenido

- La home tiene metadata completa: `title`, `description`, `canonical`, `openGraph` (imagen `banner-social.jpg` 1344×768, responde 200), `twitter:card`, `manifest`, `google-site-verification`.
- Solo **8 páginas** tienen metadata propia (landing SEO, about, blog, contacto). El resto hereda la global: `/pricing`, `/analysis`, `/products`, `/products/[slug]`, `/community`, `/guides`, `/blog/[slug]` y las legales.
- Estructura de encabezados en la home: `h1=1`, `h2=5`, `h3=14` → buena para extracción por LLMs.
- No hay `aggregateRating` (correcto: 0 reseñas).

## 3. Datos estructurados (JSON-LD)

| Página | Tipos presentes |
|---|---|
| Home | `WebSite` + `SearchAction` + `EntryPoint` + `Organization` |
| `/blog/[slug]` | `Article` + `WebPage` + `ImageObject` |
| `/products/[slug]` | `Product` |
| `/about` | `AboutPage` |

**Falta**: `SoftwareApplication` (con `offers` derived de `src/lib/pricing.ts`), `FAQPage` (la home ya renderiza `faq-section.tsx`), `BreadcrumbList` (home → blog → artículo).

## 4. Rastreo

- `robots.txt`: `allow: /`, `disallow: /dashboard/, /admin/, /api/`, sitemap absoluto ✅ (base legal y técnica correcta).
- `sitemap.xml`: 165 URLs. Las de blog/productos usan `updatedAt` real ✅; las 64 guías generaban **entradas duplicadas con la misma URL** (`/guides`) ❌ (corregido).
- `lastmod` de las páginas estáticas era `new Date()` → cambiaba cada día ❌ (corregido: se omite `lastmod` en estáticas, señal honesta).
- Sin `hreflang` ❌. Sin feed RSS ❌.

## 5. GEO (descubrimiento por IA) y analítica

- `/llms.txt` no existía → 404 ❌ (corregido con datos verificados en BD).
- Sin directivas para rastreadores de IA ❌ (corregido: se permiten los de búsqueda/citación y se bloquean los de entrenamiento).
- **Clarity bloqueado por la CSP** (evidencia real, error de consola del navegador durante la simulación de compra):
  ```
  Loading the script 'https://scripts.clarity.ms/...' violates the following Content Security Policy directive: "script-src ... https://www.clarity.ms ..."
  Loading the image 'https://c.clarity.ms/c.gif' violates ... "img-src ..."
  ```
  La CSP de producción es la misma (`next.config.mjs`) → **la analítica de Microsoft Clarity no carga hoy en producción**. Sin Clarity no hay datos de sesión, ni de abandono en `/pricing`, ni de uso del funnel.
- No hay `hreflang`, ni `llms.txt`, ni datos estructurados de aplicación → los asistentes de IA no pueden construir una ficha fiable del producto.

---

## 6. Fixes aplicados en esta rama (sin desplegar)

### 6.1 `next.config.mjs` — Clarity permitido por la CSP
```diff
- "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://us-assets.i.posthog.com https://www.clarity.ms https://www.googletagmanager.com",
+ "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://us-assets.i.posthog.com https://www.clarity.ms https://scripts.clarity.ms https://www.googletagmanager.com",
- "img-src ... https://www.google-analytics.com",
+ "img-src ... https://www.google-analytics.com https://c.clarity.ms",
- "connect-src ... https://www.clarity.ms https://c.clarity.ms ...",
+ "connect-src ... https://www.clarity.ms https://c.clarity.ms https://*.clarity.ms ...",
```

### 6.2 `src/app/robots.ts` — reglas explícitas para IA
Se permite a los rastreadores de **búsqueda/citación** (`GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `Claude-SearchBot`, `PerplexityBot`, `Applebot-Extended`, `Amazonbot`) y se bloquea a los de **entrenamiento** (`Google-Extended`, `CCBot`, `anthropic-ai`, `Bytespider`, `Diffbot`). En ambos grupos se excluyen `/dashboard/`, `/admin/` y `/api/`.

### 6.3 `public/llms.txt` — entrada para asistentes
Archivo nuevo con: qué es el producto (y que **no es diagnóstico médico**), capacidades reales, tabla de planes y packs con precios exactos tomados de `src/lib/pricing.ts`, formas de pago (PayPal/Transfermóvil), enlaces clave y legales. **Sin cifras inventadas**: las métricas cited (64 guías, 37 artículos) se Taking de la BD real y se fechan.

### 6.4 `src/app/sitemap.ts` — `lastmod` honesto y sin duplicados
- Se elimina `lastModified: new Date()` de las 20 páginas estáticas (ya no mienten "cambió hoy").
- Las guías pasan de 64 entradas con la misma URL a **una** entrada con la fecha real de la guía más reciente.

### 6.5 `src/app/pricing/layout.tsx` — metadata propia de `/pricing`
`title: "Planes y precios"` (la plantilla global `%s | The Serene Lens` ya añade la marca), `description` con precios reales, `canonical` a `/pricing` y `openGraph`/`twitter` propios. Antes esta página heredaba title y description de la home.

---

## 7. Fixes propuestos (NO aplicados — requieren decisión o contenido)

**7.1 `SoftwareApplication` + `offers`** en la home, con datos derivados de `src/lib/pricing.ts` (precios y `analysesPerMonth` como `offers`), `aggregateRating` **omitido** (0 reseñas).

**7.2 `FAQPage`** a partir del contenido ya existente de `src/components/faq-section.tsx` (hoy no hay `question`/`answer` accesibles; hay que exponer el dataset, idealmente con i18n ES/EN).

**7.3 `BreadcrumbList`** en home, `/blog`, `/blog/[slug]`, `/products`, `/products/[slug]`.

**7.4 `hreflang`** — requiere URLs por idioma (`/es/...`, `/en/...` o `?locale=`), porque hoy el idioma se autodetecta en el cliente y Google no ve las dos versiones. Es el cambio con más riesgo de enrutado: midir antes de aplicar.

**7.5 Feed RSS** (`/feed.xml`) para blog y guías.

**7.6 Rendimiento**
- Revisar `cache-control: s-maxage=31536000` en HTML con estado de sesión (evitar cachear `/pricing` y `/dashboard`).
- Instrumentar `web-vitals` en cliente y enviar a `/api/analytics` para tener LCP/INP/CLS de campo antes de tocar el edge.
- Evaluar `output: "standalone"` + caché de Cloudflare para estáticas.

**7.7 `aggregateRating`** — solo cuando existan reseñas verificadas; hoy no hay ninguna (0 en BD).

---

## 8. Plan de 30 días priorizado

| Semana | Acción | Métrica de éxito |
|---|---|---|
| 1 | Desplegar esta rama (CSP + robots + llms.txt + sitemap + metadata de `/pricing`) y **verificar en DevTools que Clarity carga** | Consola sin errores CSP; GA/Clarity con eventos |
| 1 | Corregir el `cache-control` de HTML con sesión | TTFB de `/pricing` < 1,5 s |
| 2 | Añadir `SoftwareApplication` + `FAQPage` + `BreadcrumbList` | Rich results sin errores en Search Console |
| 2 | Medir Core Web Vitals de campo | LCP < 2,5 s en móvil |
| 3 | Decidir el modelo de URLs por idioma (`hreflang` o canonical a una sola versión) | Plan documentado + riesgo medido |
| 3 | Escribir 3 artículos de blog optimizados para consultas de IA ("qué es el método [X]", "cómo elegir tu rutina") | Impresiones de long-tail en Search Console |
| 4 | RSS + verificación de `sitemap.xml` en Search Console | 0 errores de rastreo |

---

## Anexo · Comandos y URLs de referencia

```bash
# Estado de la producción (solo lectura)
curl -sI https://the-serene-lens-nuevo.onrender.com/ | grep -iE "cache-control|content-security-policy|server"
curl -s https://the-serene-lens-nuevo.onrender.com/llms.txt          # antes: 404
curl -s https://the-serene-lens-nuevo.onrender.com/sitemap.xml | grep -c "<url>"   # antes: 165 (con duplicados)
curl -s https://the-serene-lens-nuevo.onrender.com/robots.txt
```
