# EDITORIAL SCORING (M3.2, E3) — Priorización de oportunidades editoriales

> **Qué es**: un sistema determinista que responde *"¿cuál es la oportunidad
> editorial que más vale la pena desarrollar y por qué?"* a partir del Gap
> Evaluation (E2), señales opcionales de Trend Intelligence (M2) y contexto
> editorial (plataforma/formato/audiencia).
>
> **Qué NO es**: NO autoriza publicaciones, NO genera contenido, NO usa LLM,
> NO mide engagement real, NO predice resultados. Es una **cola de prioridad
> para revisión humana** (Modelo B: el ADMIN aprueba todo).

## Fórmula

```
totalScore = clamp100( Σ(wi · Fi) / Σ(wi donde Fi ≠ null) )     → [0,100],1 decimal
coverage   = Σ(wi donde Fi ≠ null)                               → [0,1]
priority   = thresholds(totalScore) ∩ GUARDAS (ver abajo)
```

- `Fi` ∈ [0,100] por factor; valores no finitos (NaN/±Infinity) → `null`
  (excluidos, **nunca convertidos en0 ni en100**).
- **Renormalización**: si un factor falta (UNKNOWN), se excluye del
  denominador y se expone en `unknownFactors` + `coverage`. Una puntuación con
  `coverage<1` **no equivale** a una evaluación completa (warning explícito).

## Pesos (HIPÓTESIS INICIALES — `EDITORIAL_WEIGHTS`)

| Factor | Peso | Fuente | Limitación principal |
|---|---:|---|---|
| `contentGap` |30% | GapEvaluation (E2) | Dependiente del corpus indexado y del matching por tokens |
| `audienceRelevance` |20% | Segmento explícito de la query | Sin métricas reales de audiencia (no hay) |
| `scientificConfidence` |20% | Evidence + confidence de M2 | Hereda límites de M2 (clasificación por keywords) |
| `platformFit` |15% | Reglas plataforma×formato | Priors documentados, **cero datos de engagement** |
| `saasRelevance` |10% | Ángulo de producto declarado | Solo funcionalidades reales del SaaS |
| `freshness` |5% | Tipo/fecha reales | Sin API de tendencias temporales |

**Los pesos no están calibrados**: son un punto de partida declarado, a
ajustar cuando existan datos de rendimiento (fase de analytics).

## Factores

### A. Content Gap (0-100) — solo desde E2
| Estado E2 | Valor | Significado |
|---|---:|---|
|`ANGLE_GAP`|100|Vacío específico **verificado con contexto**|
|`TOPIC_PARTIAL`|60|Cobertura parcial real (guía sin artículo / coincidencia débil)|
|`NEEDS_REVIEW`|40|Ambiguo — **NO es gap confirmado** (siempre <60)|
|`TOPIC_COVERED`|10|Tema ampliamente cubierto|
|`ANGLE_COVERED`|5|El ángulo ya existe|
|`UNKNOWN`|`null`|Excluido — jamás se interpreta como gap|

### B. Audience Relevance (0-100) — solo señales explícitas
`CONCRETE_CONCERN=90 · BEGINNER=80 · ENTHUSIAST=65 · GENERAL_EDUCATION=60 · UNKNOWN=null`
(no se inventan engagement, búsquedas ni estadísticas; las keywords NO
modifican este factor — solo generan warning de "demanda potencial").

### C. Scientific Confidence (0-100) — evidence ≠ confidence
```
value = evidenceM2 × multConfidence × (conflicto ?0.7 :1)
multConfidence: HIGH=1 · MEDIUM=0.9 · LOW=0.75     ← confidence ajusta FIABILIDAD
tope35 si evidenceClass=PRECLINICAL (o clase desconocida con evidence<30)
```
- `confidence HIGH` **nunca sube** una evidencia baja.
- Preclínico jamás se trata como clínico (tope + warning).
- Sin señales M2 / evidence null / no finita → `null` (excluido).

### D. Platform Fit (0-100) — reglas a priori
```
base =70 si formato válido para la plataforma ·25 si no habitual
+15 si coincide con suggestedFormat (alias ES: carrusel/reel/pin/guía/artículo/post)
−10 si WEBSITE+ARTICLE con saturación ≥3
```
| Platform | Formatos válidos |
|---|---|
|INSTAGRAM|REEL, CAROUSEL, STATIC_POST|
|FACEBOOK|STATIC_POST, CAROUSEL|
|PINTEREST|PIN, GUIDE, ARTICLE|
|WEBSITE|ARTICLE, GUIDE|

### E. SaaS Relevance (0-100) — solo funcionalidades reales
`ANALYZER=90 · KNOWLEDGE=75 · GUIDES=70 · SKIN_DIARY=65 · NONE=45 · UNKNOWN=null`
`NONE=45`: el contenido educativo **conserva valor sin CTA** (no es0, no se
infla por inserción promocional).

### F. Freshness (0-100) — fechas reales, sin urgencia inventada
```
RECENT_RESEARCH=90 · SEASONAL=80 · EVERGREEN=60 · NEEDS_VERIFICATION=40 · UNKNOWN=null
+10 si fecha real ≤90 días (tope100) · warnings: fecha futura / >18 meses / sin fecha exacta
Sin kind: se deriva de la fecha real (≤180d → research;>180d → evergreen).
```

## Thresholds (`EDITORIAL_THRESHOLDS`)

```
HIGH    : totalScore ≥75
MEDIUM  : totalScore ≥55
LOW     : resto
NEEDS_REVIEW: lo deciden las GUARDAS (tienen prioridad sobre el score)
```

## Guardas de seguridad (orden: las guardas mandan sobre el score)

1. E2 `NEEDS_REVIEW`/`UNKNOWN` → prioridad **NEEDS_REVIEW** (nunca confirmada).
2. `coverage <0.8` → tope **MEDIUM** (scoring incompleto).
3. `confidence LOW` de M2 → tope **MEDIUM**.
4. `evidence <40` **o desconocida** → tope **MEDIUM** (sin fuerza científica verificable no hay HIGH).
5. Conflicto científico M2 → tope **MEDIUM** + warning de revisión reforzada.
6. Tendencia **DISCARD** de M2 → tope **MEDIUM** (no se convierte automáticamente en alta prioridad).
7. Keywords → **solo warning** ("señal POTENCIAL, NO demanda comprobada"), efecto numérico **cero**.

## Resultado (`EditorialScoreResult`)

`totalScore · breakdown (valor/peso/reason por factor) · weights · coverage ·
reasons[] · warnings[] · unknownFactors[] · priority · query · platform · format`

**Determinista y reproducible**: mismas entradas → mismo resultado (pasar
`now` explícito para excluir el reloj del sistema). Sin I/O, sin secretos.

## Ejemplos

| Escenario | total | priority | Por qué |
|---|---:|---|---|
| Gap de ángulo + audiencia principiante + evidencia40 + analyzer |75.0|**HIGH**|threshold exacto, coverage1, sin guardas|
| Mismo pero evidencia39|74.8|**MEDIUM**|<75 + evidencia<40|
| Ángulo ya cubierto + evidencia65|55.0|**MEDIUM**|gap5→ poco valor|
| Cualquier score + confidence LOW|alto|**MEDIUM**|guarda3|
| E2 NEEDS_REVIEW + evidencia90|cualquiera|**NEEDS_REVIEW**|guarda1|

## Limitaciones

1. Pesos sin calibrar (hipótesis) — priorizar ≠ acertar.
2. `platformFit` no tiene datos de engagement (reglas a priori explícitas).
3. `audienceRelevance` depende de que el llamador declare el segmento.
4. Matching por tokens sin sinónimos (hereda E2): gaps falsos posibles →
   por eso `NEEDS_REVIEW` existe y las guardas son conservadoras.
5. E3 no conoce el rendimiento pasado de piezas publicadas (views=0 hoy).
6. Sin fuentes de volumen de búsqueda: keywords ≠ demanda.

## Relación con M2

- **NO modifica** Trend Intelligence: solo type-imports (`ConfidenceLevel`,
  `Action`, `EvidenceClass`).
- `TrendScore.total` (tendencia) y `EditorialScore.totalScore` (oportunidad
  editorial) son magnitudes **distintas**: una tendencia popular puede tener
  baja prioridad editorial (contenido ya cubierto) y viceversa.
