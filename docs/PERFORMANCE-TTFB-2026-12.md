# Rendimiento y TTFB — diciembre 2026

Auditoría y correcciones del **Time To First Byte** (TTFB) de producción
(`the-serene-lens-nuevo.onrender.com`) y del comportamiento de caché de las
rutas públicas.

- **Fecha**: 2026-12-12
- **Rama**: `feat/optimizacion-ttfb`
- **Base**: `main` = `e1e1df7` (PR #4 "cancelación de suscripción", ya en producción)
- **Alcance**: solo código y documentación. **Sin despliegue** (este PR no se mergea
  sin revisión) y sin llamadas de pago.

---

## 1 · Diagnóstico: de dónde viene el TTFB

Medición con `curl -w` (4 rutas, 3 tomas cada una, conexión desde Cuba):

| ruta | dns | connect | tls | **ttfb** | total | caché en origen |
|---|---|---|---|---|---|---|
| `/` | 0,335 | 0,557 | 0,800 | **1,183** | 2,624 | `x-nextjs-cache: HIT`, `x-nextjs-prerender: 1` |
| `/api/health` | 0,243 | 0,518 | 0,903 | **3,073** | 3,081 | dinámica |
| `/_next/static/chunks/…js` | 0,374 | 0,540 | 0,891 | **1,424** | 1,432 | estático (CDN de Render) |
| `/blog` | 0,207 | 0,465 | 0,701 | **0,907** | 2,178 | **dinámica** (sin `x-nextjs-cache`) |

Descomposición:

1. **~0,7–0,9 s son DNS + TCP + TLS** (trayecto Cuba → US). Es latencia de red
   pura: **ningún cambio de código la reduce**. Solo la_cache en el borde la
   elimina (el HTML deja de viajar hasta el origen).
2. **~0,2–0,5 s de espera en el servidor**, incluso para una página que Next
   sirve como **HIT estático**. Es el coste de la instancia Render (plan
   `free`: CPU limitada + *spin-down*).
3. `total > ttfb` ⇒ el resto es el *streaming* del HTML (el primer byte llega
   antes de terminar el documento). Por eso la perception de carga no es igual
   al TTFB.

**Conclusión**: el TTFB alto **no** viene de Next renderizando lento, sino de
(a) la distancia de red hasta el origen y (b) la ausencia de caché en el borde
(`cf-cache-status: DYNAMIC` en todas las respuestas). El trabajo de código
necesario es, por tanto, **dejar las páginas públicas cacheables en el edge**
y **que el origen no tenga que renderizar nada en cada visita**.

### 1.1 · Auditoría de caché real (105 URLs del sitemap, `HEAD` a producción)

| tipo | nº | ejemplos |
|---|---|---|
| **Dinámicas** (`private, no-cache, no-store, max-age=0, must-revalidate`) | **77** | 39 de `/products/*` + 38 de `/blog/*` |
| Estáticas (`s-maxage=31536000`) | 18 | `/`, `/pricing`, `/about`, `/products`, `/community`, `/guides`, landing pages, páginas legales |
| Sin `cache-control` (404 / redirects) | 10 | — |

**Hallazgo**: las rutas con *slug* (`/blog/[slug]`, `/products/[slug]`) se
renderizaban **en cada petición** porque no tenían `generateStaticParams`
(Context7, `/vercel/next.js` v16: *"Without it, the route falls back to dynamic
rendering at request time"*). `/blog` (listado) tampoco cacheaba.

Además, Next emite `s-maxage=31536000` (**1 año**) en las páginas estáticas:
inaceptable si un CDN las cachea (contenido obsoleto durante meses).

### 1.2 · Cold starts

`render.yaml` usa **plan `free`** ⇒ la instancia se duerme tras inactividad y
cada visita real paga un arranque en frío de **7–9 s** (medido: `/` 7,44 s en
la primera toma).

Existe `.github/workflows/keep-alive.yml` (ping cada 10 min a
`/api/cron/keep-alive`), pero **los runs del scheduler de GitHub Actions tienen
huecos medidos de 4 a 17 horas** (últimos 20 runs: 12-dic 11:10 ← 11-dic 21:10
← 11-dic 04:25 ← 10-dic 11:14 ← 09-dic 23:07 ← …) ⇒ la instancia duerme
horas y el keep-alive no cubre el hueco.

---

## 2 · Cambios implementados en esta rama

### 2.1 · ISR y `generateStaticParams` en el contenido público

| Archivo | Cambio |
|---|---|
| `src/app/blog/page.tsx` | `dynamic = "force-dynamic"` → **`revalidate = 300`** (el listado deja de hacer 2 consultas a Supabase por petición) |
| `src/app/blog/[slug]/page.tsx` | **`revalidate = 300`** + **`generateStaticParams()`** (pregenera los slugs publicados) |
| `src/app/products/[slug]/page.tsx` | **`generateStaticParams()`** sobre `Product.isActive` (la ruta ya declaraba `revalidate = 3600`, pero sin `generateStaticParams` era dinámica) |

Los tres archivos son *server components* que **no leen cookies ni sesión** ⇒
convertirlos a ISR no personalized nada por usuario. La paginación del blog la
sigue haciendo el cliente contra `/api/blog` (datos de la 1.ª página servidos
por la página prerenderizada).

### 2.2 · Cabeceras de caché de borde (whitelist explícita de rutas públicas)

`next.config.mjs`:

- Rutas **estáticas** (`/`, `/about`, `/pricing`, `/products`, `/products/:path*`,
  `/guides`, `/guides/:path*`, `/terms`, `/refunds`, `/payment-policy`,
  `/privacy`, `/security`, `/landing/:path*` y las landings SEO):
  `Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400`
  + `CDN-Cache-Control` equivalente.
  → **capamos el `s-maxage=31536000` de Next** a 1 h con revalidación en segundo
  plano: una CDN puede cachear sin servir contenido de un año.
- Rutas **ISR** (`/blog`, `/blog/:path*`): solo `CDN-Cache-Control:
  public, s-maxage=300, stale-while-revalidate=86400` (no se toca el
  `Cache-Control` de Next, para no pisar la política ISR).
- **Nunca** en `/dashboard`, `/admin`, `/api`, `/login`, `/register`.
- `/community` y `/analysis` quedan **fuera** a propósito: la primera muestra
  contenido de usuarios y la segunda es la app con sesión.

### 2.3 · El HTML público ya no lleva `Set-Cookie` ⇒ es cacheable en el edge

El *middleware* emitía el cookie `csrf-token` en **todas** las rutas, lo que
impedía cachear el HTML en el borde (una respuesta con `Set-Cookie` no se
cachea). Solución (3 piezas):

- `src/middleware.ts`: new `isCookieFreePublicPath()` — el cookie **ya no se
  emite** en `/`, `/about`, `/pricing`, `/blog`, `/products`, sus subrutas y
  `/landing/*`. El resto de rutas (dashboard, comunidad, guías, APIs) **no
  cambia**, y la comprobación de ADMIN (`getToken`) es idéntica.
- `src/app/api/csrf/route.ts` (nuevo): `GET` emite el cookie CSRF bajo demanda
  (`64` hex, `SameSite=Strict`, `httpOnly=false` porque lo lee JS) y **no lo
  pisa** si ya existe. `Cache-Control: no-store`.
- `src/lib/csrf-client.ts`: `ensureCsrfToken()` pide `/api/csrf` si el cookie
  no está, y `apiFetch` (ahora `async`) la usa en métodos distintos de
  GET/HEAD/OPTIONS.

El token **nunca viaja dentro del HTML**: se lee del cookie en el cliente, así
que servir HTML cacheado es seguro (cada visitante tiene su cookie). Las 75
mutaciones del repo usan `apiFetch` y nadie lee el cookie CSRF fuera de
`csrf-client.ts` ⇒ ninguna otra ruta se ve afectada.

### 2.4 · Keep-alive y cold starts

- `.github/workflows/keep-alive.yml`: intervalo `*/10` → **`*/5`** + bloque
  `concurrency` (evita solapamientos) + nota sobre los huecos del scheduler.
- `render.yaml`: bloque `services: - type: cron` **comentado** (keep-alive cada
  5 min) porque **Render solo permite cron jobs en planes de pago**; comentario
  en `plan: free` explicando el *spin-down*.

---

## 3 · Pasos que NO son código (dashboard / decisiones)

Ordenados por impacto sobre el TTFB real:

1. **Caché en el borde (impacto alto)** — hace falta **dominio propio**
   (`*.onrender.com` no es zona del cliente, así que Cloudflare no lo cachea).
   Con el dominio propio: regla de Cloudflare **"Cache Everything"** para las
   rutas públicas (misma whitelist de §2.2) y **bypass** para `/dashboard*`,
   `/admin*`, `/api/*`, `/login*`, `/register*` y cualquier ruta con sesión.
   Con eso, el TTFB de `/` y `/pricing` pasa de ~1,2 s a ~0,1–0,2 s (el HTML se
   sirve desde el PoP más cercano) y desaparece el arranque en frío.
2. **Cold starts (impacto alto)** — Render `free` duerme la instancia.
   Opciones: (a) **plan Starter** (sin *spin-down* + cron nativo, con coste
   mensual), o (b) un **pinger externo** gratuito (UptimeRobot / cron-job.org)
   cada 5 min contra `/api/cron/keep-alive`, que no depende del scheduler de
   GitHub. El workflow de GitHub se queda como red de seguridad.
3. **Cache-Control de la API de salud** — `/api/health` responde
   `private, no-cache` (correcto); no cachear.

---

## 4 · Landmine corregido

`render.yaml` declaraba `PAYPAL_API_URL: https://api-m.paypal.com` (**LIVE**)
mientras que **producción usa sandbox** (`https://api-m.sandbox.paypal.com`,
verificado con `?deep=1`). Si alguien sincroniza el blueprint de Render, el
producción apuntaría a LIVE con credenciales sandbox ⇒ todos los cobros
fallarían. Corregido a sandbox en esta rama.

---

## 5 · Riesgos pendientes

| Riesgo | Impacto | Estado |
|---|---|---|
| Sin caché en el borde (`cf-cache-status: DYNAMIC`) | TTFB = red + origen | **Requiere dominio propio + regla de Cloudflare** (paso 3.1) |
| *Spin-down* del plan `free` | Arranques en frío de 7–9 s | **Requiere plan de pago o pinger externo** (paso 3.2) |
| Scheduler de GitHub Actions con huecos de 4–17 h | Keep-alive no cubre | Mitigado a `*/5`; la cobertura real es el pinger externo |
| Caché de CDN sin revalidación on-demand | `revalidateTag`/`revalidatePath` solo purgan la caché de **Next** | Al purgar hay que purgar también la CDN (documentado) |
| `/blog` ISR (5 min) | Un post nuevo tarda ≤5 min en la 1.ª página | Aceptable (la paginación del cliente ya iba contra `/api/blog`) |
| `s-maxage` de 1 h en páginas de marketing | Un deploy tarda ≤1 h en reflejarse en la CDN | Aceptable y muy preferable a 1 año |

---

## 6 · Reproducir la auditoría

```bash
# cabeceras de una ruta concreta
curl -sSI https://the-serene-lens-nuevo.onrender.com/blog | grep -iE "cache-control|x-nextjs-cache|x-nextjs-prerender"

#TTFB desglosado
curl -s -o /dev/null -w "dns:%{time_namelookup} tcp:%{time_connect} tls:%{time_appconnect} ttfb:%{time_starttransfer} total:%{time_total}\n" \
  https://the-serene-lens-nuevo.onrender.com/

# recorrido del sitemap (cache-control de cada URL)
bash scripts/check-cache-headers.sh   # requiere curl + python3
```
