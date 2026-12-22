# ANÁLISIS P0 de copy — para decisión del dueño

> **Origen**: auditoría de copy (agente, 2026-12-19, nota 5,5/10) + **verificación propia
> contra el código** (2026-12-22, rama `main` = `a86c020`). Sólo se incluyen aquí los P0
> **que se pudieron reproducir**; los que no, se marcan como "no reproducible".
> **Decisión pendiente del dueño por cada punto**: A) cambiar el texto · B) cambiar el
> código · C) dejarlo y anotarlo. Los textos legales son decisiones de negocio.

## 1. Proveedor de IA declarado vs real (privacy + terms) — **REAL, el más grave**

- **Hoy dice**: `/privacy` cita "Google Gemini, modelo **gemini-3.5-flash-lite**" (línea 43,
  modelo **inexistente**), "Se envían a la API de Gemini (Google)… Google puede usar el
  contenido para mejorar sus productos" (69/73), y en terceros "se transmiten también a
  **Google (Gemini) y Groq**" (148). `/terms` dice "procesadas por inteligencia artificial
  (**Gemini 2.0**…)" (59).
- **Realidad del código**: el análisis usa **Groq con `openai/gpt-oss-120b`**
  (`src/lib/groq-chat.ts:8`; comentario del propio fichero: llama-3.3-70b fue retirado).
  **NVIDIA NIM fue ELIMINADO** del flujo de fotos reales por sus Trial Terms
  (`src/lib/vision.ts:6`) — el texto de `/privacy` que dice "retiró NVIDIA NIM" es correcto.
- ⚠️ Nota: el agente de copy afirmó lo contrario ("NVIDIA es el principal y los textos lo
  niegan") — **verificado y descartado**: el código no usa NVIDIA.
- **Opciones**: **A (recomendada)** — reescribir las 3 menciones: proveedor = **Groq,
  modelo gpt-oss-120b**, quitar las promesas sobre Gemini y ajustar la lista de terceros
  (Groq, sí; Google/Gemini, no). B) implementar Gemini de verdad (no tiene sentido hoy).
- **Impacto si no se arregla**: privacidad falsa en un producto de salud = riesgo legal real.

## 2. Promesas de email que no existen (4-5 menciones) — **REAL**

- **Hoy dice**: "recibirás un recibo por email", email de bienvenida, de trial terminado, etc.
- **Realidad**: `src/lib/email.ts` es **stub total** (`sendEmail()` no envía nada; los 3
  builders devuelven "Próximamente").
- **Opciones**: **A (recomendada)** — quitar/ajustar las promesas hasta que exista email real
  (el onboarding ya va por Telegram). B) implementar email real (pendiente, más trabajo).

## 3. Cookies declaradas incompletas (`/privacy` §7) — **REAL**

- **Hoy dice**: "usamos cookies esenciales" + sesión JWT httpOnly. **PostHog sí está
  declarado** (línea 143).
- **Realidad**: **Google Analytics y Microsoft Clarity cargan en producción** (verificado
  por el E2E) y no están declaradas; `locale` es localStorage, no cookie.
- **Opciones**: **A (recomendada)** — declarar GA + Clarity (qué miden, duración) y aclarar
  el `locale`. B) quitar los scripts (perderías métricas).

## 4. "Renovación automática" en la política de pagos — **REAL**

- **Hoy dice**: la política de pagos promete renovación automática.
- **Realidad**: el cobro es **único** (PayPal/QvaPay/TropiPay, sin PayPal Subscriptions);
  sin renovación ni cancelación implementadas (ya lo tienes marcado en `ESTADO.md`).
- **Opciones**: **A (recomendada, ya decidida antes)** — quitar la promesa y describir el
  cobro único + expiración a 30/365 días. B) implementar renovaciones (fuera de alcance).

## 5. Tabla de precios de la política de pagos — **REAL**

- **Hoy dice**: tabla incompleta y con **PRO a $14,99**.
- **Realidad**: PRO = **$9,99**; PRO+ = $14,99 (`src/lib/pricing.ts`); packs
  BASIC 1,99 / POPULAR 2,99 / PACK_10 5,99 / ADVANCED 7,99 / PACK_25 11,99 (tus precios del
  fix 5).
- **Opciones**: **A (recomendada)** — regenerar la tabla desde `pricing.ts` (completa y con
  los valores reales). B) dejarla y arriesgar reclamos.

## 6. Modal de Transfermóvil pidiendo USD cuando el pago es en CUP — **REAL (UI)**

- **Hoy**: el modal/formulario de registro manual de transferencia habla de importe en USD.
- **Realidad**: Transfermóvil es el canal **CUP** (los importes se muestran con
  `priceCUP`); pedir USD confunde al cliente cubano.
- **Opciones**: **A (recomendada)** — el form debe pedir **CUP** (o mostrar ambos, con CUP
  como principal). B) dejarlo (confusión real en el canal principal de Cuba).

## 7. Pro+ Anual más caro que 12 meses sueltos — **REAL (decisión de precio)**

- **Hoy**: PRO_PLUS_ANNUAL = **$185** vs 12 × $14,99 = **$179,88** ⇒ el "anual" sale **más
  caro** y además la UI dice "Ahorras vs. mensual" (falso).
- **Opciones**: **A (recomendada)** — fijar PRO_PLUS_ANNUAL = **$179,99** (o menos, p. ej.
  $169,99) ⇒ el rótulo de ahorro vuelve a ser verdad. B) quitar el rótulo de ahorro de ese
  plan. C) dejarlo (mala fe aparente).
- ⚠️ Es un **cambio de precio**: tú decides el número.

## 8. Cuota del plan gratuito "1/mes" vs 3 — **NO REPRODUCIBLE** (cerrada)

- El informe del agente decía "1/mes". Verificado en las 4 páginas legales + home/pricing/
  dashboard con múltiples redacciones: la única mención de cuota es **correcta**
  (`/pricing`: "Essential con **3 análisis al mes**" = `analysesPerMonth: 3`).
- **Acción**: ninguna (anotado como hallazgo no reproducible; si aparece en alguna página
  que el agente viera y yo no, dímelo).

## 9. "Título" y "banners de pago con erratas" (P1 del agente, subido aquí) — pendiente de revisar

- Erratas con tildes en los banners de pago y textos ES hardcodeados en
  `/dashboard/subscription` ⇒ **arreglar en el mismo PR que los puntos 1-7** (barato).

## Resumen de decisión (marca con X)

| # | Tema | Opción recomendada | ¿Autorizas? |
|---|---|---|---|
| 1 | Proveedor IA en legales → **Groq / gpt-oss-120b** | A | ☐ |
| 2 | Quitar promesas de email (stub) | A | ☐ |
| 3 | Declarar GA + Clarity en cookies | A | ☐ |
| 4 | Quitar "renovación automática" | A | ☐ |
| 5 | Tabla de precios real desde `pricing.ts` | A | ☐ |
| 6 | Modal Transfermóvil en CUP | A | ☐ |
| 7 | PRO_PLUS_ANNUAL = $179,99 (o el que digas) | A | ☐ |
| 8 | Cuota FREE 1/mes | — (no existe) | — |
| 9 | Erratas banners + textos ES duros | A | ☐ |

**Si marcas todo "A"**: 1 PR único `fix(legal)` con los 9 puntos (sólo textos + 1 precio),
sin tocar código de producto. Puedo prepararlo completo y mergearlo con CI verde, como los
anteriores.
