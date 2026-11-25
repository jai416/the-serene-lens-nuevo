# CONTENT BRIEF (M3.3, E4) — Instrucciones editoriales verificables

> **Qué es**: un motor determinista que transforma una oportunidad evaluada
> por E3 (`EditorialScoreResult`) en un **Content Brief estructurado**: las
> instrucciones que guiarán la futura creación (E5).
>
> **Qué NO es**: NO genera artículos, carruseles ni Reels; NO publica; NO
> aprueba nada. **Un brief nunca equivale a aprobación de publicación** — el
> ADMIN aprueba en el flujo Modelo B. El brief no contiene campos de
> publicación, aprobación ni permisos (verificado por test).

## Flujo de generación

```
E1 Corpus Index ─┐
E2 GapEval       ├─→ E3 EditorialScore ──┐
señales M2       ┘                       ├─→ buildContentBrief(input) → ContentBriefResult
fuentes reales (TrendSource/BriefSource)─┘        │
                                                   ├─ identification (id determinista FNV-1a)
                                                   ├─ justification  (E3 + E2 reales)
                                                   ├─ contentPlan    (plataforma/formato/estructura)
                                                   ├─ scientificPlan (fuentes clasificadas con M2)
                                                   ├─ saasRelation   (CTA solo si es natural)
                                                   └─ humanReview    (warnings/missing/verification/risks)
```

Función principal: `buildContentBrief({ gap, context, score, trend?, sources?, now })`.
Puro, determinista (mismo input → mismo output), sin I/O ni secretos.

## Estados (`BriefStatus`)

| Estado | Cuándo | Significado |
|---|---|---|
|`READY_FOR_REVIEW`|Guardas superadas|Listo para revisión humana — **NO publicable sin ADMIN**|
|`NEEDS_REVIEW`|Cualquier guardas falla|Requiere revisión antes de usar|
|`BLOCKED`|Tema vacío o tendencia M2 `DISCARD`|No genera brief de producción|

**Precedencia de guardas** (decideStatus, en orden):
1. tema vacío → **BLOCKED** · tendencia `DISCARD` → **BLOCKED**
2. E2 `NEEDS_REVIEW`/`UNKNOWN` o E3 `NEEDS_REVIEW` → **NEEDS_REVIEW**
3. sin señales M2 / evidence no finita / **sin fuentes** → **NEEDS_REVIEW** (nunca se inventan afirmaciones)
4. conflicto científico → **NEEDS_REVIEW** (revisión obligatoria)
5. `coverage <0.8` → **NEEDS_REVIEW**
6. si no → **READY_FOR_REVIEW**

`isComplete = coverage≥1 ∧ sin factores desconocidos ∧ fuentes presentes ∧
sin conflicto ∧ READY` — si es `false`, el brief se marca explícitamente como
**borrador de instrucciones incompleto** (warning permanente).

## Estructura del Content Brief

### Identification
`id` (hash FNV-1a determinista de tema+ángulo+plataforma+formato) · `topic` ·
`angle` · `audience`/`audienceLabel` (5 segmentos con etiqueta en español) ·
`intent` (declarado o default educativo) · `language: "es"`.

### Justificación
Todo sale de E3/E2 reales: `e3Priority`, `e3TotalScore`, `e3Breakdown`,
`e3Coverage`, `selectionReasons` (reasons de E3), `e2Status`,
`e2TopicCoverage`, `matchingWarnings` (warnings E3 + razones de E2 con
avisos de falsos gap + demandSignal de keywords).

### Content Plan
`platform`/`format` **espejo exacto de E3** (nuevos formatos inventados) ·
`objective` (audiencia + tema + estética premium/cinematográfica/sin rostros) ·
`problemSolved` · `centralMessage` (sin promesas ni diagnósticos) ·
`hookSuggestion` (**marcado como sugerido — se reescibe en E5**) ·
`narrativeStructure` (tabla fija por formato: REEL/CAROUSEL/STATIC_POST/PIN/ARTICLE/GUIDE) ·
`keyPoints` (dedupe de tema+ángulo+subtema) · `cta` (opcional).

### Scientific Plan
- `claims[]`: **`text` = título REAL de la fuente (verbatim)** — cero citas,
  autores, estudios o porcentajes inventados (test lo verifica). Cada claim
  lleva `sourceUrl`, `evidenceClass` (clasificada con `classifyEvidence` de
  M2 — reutilizado, no duplicado), `support` (CLINICAL/REVIEW/CASE/
  PRECLINICAL/UNCLASSIFIED), `limitations[]` y `mustAvoid[]` por clase.
- `evidenceBreakdown` · `sourcesUsed` (trazabilidad) · `clinicalAllowed`
  (true solo con humanos o revisiones) · `avoidClaims` (reglas globales M3.0 §7:
  sin diagnósticos, sin promesas, sin % sin fuente, sin consenso sin revisión,
  preclínico nunca clínico) · `uncertainties[]`.

**Preclínico**: se etiqueta con tope y advertencias — JAMÁS se presenta como
clínico. **Sin fuentes**: `claims=[]` + NEEDS_REVIEW (no se inventa nada).

### SaaS Relation
Del `saasAngle` de E3: `ANALYZER/KNOWLEDGE/GUIDES/SKIN_DIARY` → `related:true`
con CTA natural (tabla de plantillas, una por funcionalidad real) ·
`NONE` → `related:false, cta:null` ("el contenido educativo se sostiene por
sí mismo — NO se fuerza promoción") · `UNKNOWN` → sin conexión asumida.

### Human Review
`warnings[]` · `missingInfo[]` (factores E3 sin dato, señales M2 ausentes) ·
`needsVerification[]` (keywords≠demanda, freshness pendiente, guías del tema
que podrían contener el ángulo, formato no sugerido) · `scientificRisks[]`
(conflicto, sin fuentes, solo preclínico, evidencia débil, DISCARD) ·
`editorialReadiness` (= status).

## Guardas obligatorias (todas con test)

| Guarda | Resultado |
|---|---|
|E3 NEEDS_REVIEW|brief NEEDS_REVIEW|
|Datos científicos insuficientes|claims=[] + NEEDS_REVIEW, nunca afirmaciones inventadas|
|Tendencia DISCARD|BLOCKED (sin brief de producción)|
|Evidencia conflictiva|NEEDS_REVIEW + riesgo "revisión OBLIGATORIA"|
|Solo preclínica|claims limitados + `clinicalAllowed=false` + riesgo visible|
|Gap E2 ambiguo (NEEDS_REVIEW/UNKNOWN)|NEEDS_REVIEW, nunca oportunidad confirmada|
|Keywords SEO|solo advertencias "NO es prueba de demanda real", efecto numérico cero|
|Cobertura insuficiente|`isComplete=false` + warning "NO completo"|

## Calidad editorial

Prioriza principiantes/entusiastas y problemas concretos (acné, manchas, piel
grasa/sensible) vía `audienceLabel` y `objective`; exige estética **premium,
cinematográfica, limpia, sin rostros/avatares** (visuales de ingredientes,
texturas, líquidos, laboratorio) en el objetivo; adaptable a las4 plataformas
(E3 define plataforma/formato). **Sin métricas de engagement inventadas ni
tendencias inventadas**: todo sale de E2/E3/M2/fuentes reales.

## Limitaciones

1. Las plantillas de hook/CTA/estructura son **esqueletos deterministas** —
   la redacción real ocurre en E5 con revisión humana.
2. `claims` = títulos de fuentes verbatim: no resume estudios (evita
   inventar); el resumen fiel es trabajo de E5 con las fuentes a la vista.
3. Hereda límites de E1/E2/E3: matching por tokens, pesos sin calibrar.
4. `id` es determinista pero no único globalmente (mismo tema+formato →
   mismo id): es un identificador de *oportunidad*, no de publicación.
5. Sin fuentes externas: la verificación factual final la hace el humano.

## Relación con el resto

- **Reutiliza**: `GapEvaluation` (E2), `EditorialScoreResult`/`EditorialContext`/
  `TrendSignals` (E3, type-only), `classifyEvidence` de M2 (runtime puro).
- **No modifica**: E1, E2, E3, M2, CMS, admin, cron.
- Siguiente paso (E5, futuro): recibir este brief + fuentes → borrador de
  contenido con la capa de seguridad científica de M3.0 §7.
