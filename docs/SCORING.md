# SCORING — Trend Intelligence (M2.1, core determinista)

> **Alcance**: solo funciones puras (`src/lib/trends/{evidence,scoring,recommend}.ts`).
> Sin persistencia, sin cron, sin rutas, sin BD, sin LLM. El llamador futuro (M2.2)
> leerá `Trend`/`TrendSource` y pasará los datos. Todo es idempotente y explicable.

---

##1. Factores y pesos (aprobados en M2)

| Factor | Peso | Qué mide | Fuente de datos |
|---|---|---|---|
| `momentum` | **20%** | Crecimiento de actividad del tema | Historial de observaciones (**no disponible aún** → `null`) |
| `credibility` | **15%** | Prior de calidad del publisher | `TrendSource.publisher` |
| `evidence` | **30%** | Calidad del **diseño** del mejor estudio | `title`/`excerpt`/`kind`/`publishedAt` |
| `topicRelevance` | **15%** | Encaje con la taxonomía del producto | léxico dermatológico + `Trend.category` |
| `audience` | **10%** | Señal de NUESTRA audiencia | `Trend.internalMentions`, `origin` |
| `opportunity` | **10%** | Hueco de contenido vs lo publicado | Corpus externo (BlogPost/BotKnowledge/SEO_KEYWORDS) |

### Fórmulas

```
momentum      = null si observaciones <2 o crecimiento no medido
                si no: min(100, 40·log2(1 + max(0, fuentesNuevasEnVentana)))
                (crecimiento negativo →0; NaN/±Infinity → null INVALID_GROWTH)
credibility   = media ponderada por independencia de tiers:
                PubMed=70 · Wikipedia=40 · desconocido/no-catalogado=30
                (publisher identificable repetido: peso = min(1+(n−1)·0.25, 2))
evidence      = 0.7·mejorScore + 0.3·segundaMejor   (solo fuentes clasificables)
                sin clasificables → 20 (índice ≠ validez)
                sin fuentes → null (factor excluido)
topicRelevance= 0.6·(% fuentes con léxico dermatológico)·100 + 0.4·pesoCategoría
                (ingredient/concern=100, faq=85, research=70, product=60, otro=50)
                sin fuentes → null
audience      = clamp100( min(100, menciones·35) + (origin==both ? 15 : 0) )
                → clamp FINAL en100: el bonus de "both" NUNCA supera100
                menciones null → null (desconocido ≠0)
                menciones NaN/±Infinity o negativas → null INVALID_AUDIENCE
                (no se convierten en0 artificial)
opportunity   = clamp100( (100 − overlap) · (0.5 + 0.5·evidenceSegura/100) )
                evidenceSegura = evidence acotada a0-100; null/no finita →
                neutral0.5 (desconocida, no0 artificial)
                sin corpus → overlap=100 y oportunidad=20 (conservador)
                ⚠ overlap=100 además BLOQUEA CREATE_CONTENT (regla overlap≤50)
                overlap = contención máxima (tokens del tema presentes en una
                pieza existente / total de tokens del tema) ·100

total         = Σ(wi·Fi) / Σ(wi donde Fi es no-nula y finita)   → [0,100],1 decimal
coverage      = Σ(wi donde Fi es no-nula y finita)              → [0,1]
```

**Renormalización**: si `momentum=null` el denominador es0.8 y el resto pesa
proporcionalmente más. `coverage` expone cuánto del modelo se aplicó.

**Validación de no-finitos (hardening M2.1.2)**: NaN/±Infinity en cualquier
factor lo convierte en `null` con `missingReason=INVALID_*` — **jamás se
convierte en0 artificial** y jamás contamina `total`/`coverage`. En
`computeConfidence`, entradas no finitas → nivel **LOW** con restriction
`INVALID_INPUT` (no se fabrica un nivel a partir de NaN).

##2. Evidencia (clasificación de diseño)

Orden de reglas (primera coincidencia gana) sobre **título primero, luego excerpt**
(el abstract no contamina la clase si el título ya nombra el diseño):

| Orden | Clase | Gatillo (keywords) | Score |
|---|---|---|---|
|1|`META_ANALYSIS`|meta-analysis|100|
|2|`SYSTEMATIC_REVIEW`|systematic/scoping review|90|
|3|`PRECLINICAL`|in vitro, in vivo, murine, mice, animal model, cell line…|30|
|4|`RCT`|randomi[sz]ed **+** (trial\|placebo\|controlled\|blind)|80|
|5|`OBSERVATIONAL`|cohort, case-control, cross-sectional, prospective, registry…|60|
|6|`CASE_REPORT`|case report, case series, a case of|40|
|7|`NARRATIVE_REVIEW`|review, narrative, overview, perspectives|35|
|8|`UNCLASSIFIED`|—|0|

- **"Estar en PubMed" suma0 puntos**: el índice es requisito de entrada, no validez.
- `kind` explícito (`paper:rct`…) tiene prioridad (vocabulario extensible, sin migración).
- `kind=encyclopedia/web/rss` → **nunca** evidencia primaria.
- **Obsolescencia**: clases ≥observacional con fecha >5 años → score ×0.8 + flag.
- Fecha ausente/inválida → sin castigo de fecha (pero resta a la clasificabilidad de confidence).
- **Conflictos**: entre las2 mejores fuentes clasificables, frases positivas en
  una Y negativas en **otra** → `conflict=true` (un solo artículo con frases
  opuestas NO es contradicción).

**Limitaciones del clasificador por keywords** (aceptadas y documentadas):
no es semántica; diseños sin nombre literal caen a UNCLASSIFIED; el abstract
puede mencionar diseños ajenos (mitigado con título-primero); el conflicto por
frases puede fallar — por eso SOLO capa confidence a MEDIUM y fuerza INVESTIGATE.

##3. Confidence

```
raw = 0.40·coverage + 0.30·min(independientes/3, 1) + 0.30·clasificablesRatio
HIGH ≥0.80 · MEDIUM ≥0.55 · LOW <0.55
```

**Tope conservadores** (se registran en `restrictions[]`, aunque no bajen nivel):

| Condición | Tope |
|---|---|
| Conflicto de evidencia | MEDIUM |
| <2 unidades primarias (fuente única) | MEDIUM |
| <2 grupos primarios independientes | MEDIUM |
|0% fuentes clasificables | MEDIUM |
|0 fuentes primarias | **LOW** |

##4. Independencia de fuentes (anti-doble-conteo)

Orden real de deduplicación (M2.1.2):

1. **PMID** (si la URL lo contiene) tiene **prioridad** — espejos con URL
   distinta (`pubmed.ncbi…/123/` vs `ncbi.nlm.nih.gov/pubmed/123/`) cuentan una vez.
2. **URL normalizada**: minúsculas + sin barra final + se eliminan SOLO params
   de tracking (`utm_*`, `fbclid`, `gclid`, `msclkid`, `igshid`, `mc_cid`,
   `mc_eid`, `_ga`, `yclid`, `twclid`) y el resto de params **se conservan y
   ordenan** (parámetros de identificador de artículo NO se borran: dos
   artículos que solo se diferencian por `?id=` nunca se fusionan). Sin
   stemming.
3. **Título normalizado** (≥3 tokens, sin acentos/minúsculas) para URLs
   distintas sin PMID; títulos cortos no se deduplican (demasiado genéricos).

Después: Wikipedia/encyclopedia = unidad válida pero **no primaria** (no cuenta
para `independentPrimaryCount` ni para evidencia).

Publisher-index (`PubMed`/`NCBI`) **no agrupa** — no es el editorial real: se
dedupe por URL/PMID/título y se anota la limitación en `notes` **en vez de
adivinar** el journal. Publisher identificable sí agrupa (varios papers del
mismo journal no inflan la independencia).

**Limitación**: sin campo `journal`, la "independencia real" entre papers de
distintas revistas no puede verificarse hoy — se aproxima con dedupe + capas de
confidence. Candidato a campo futuro (additivo) si M2.2 lo justifica.

##5. Recomendaciones (primer-match-gana; `THRESHOLDS` exportado y ajustable)

```
0) sourceCount ==0                      → DISCARD   (evidencia imposible)
1) F_topic <40                          → DISCARD   (fuera de alcance)
   (F_evidence<40 AND audiencia==0 MEDIDA AND F_cred<50) → DISCARD
2) CREATE_CONTENT exige TODAS:
   confidence ≥MEDIUM · sin conflicto · F_evidence ≥60 · F_topic ≥70
   overlap ≤50 · independientes ≥2 · coverage ≥0.7
   y (audiencia ≥40 O categoría core [ingredient|concern])
3) INVESTIGATE si:
   audiencia ≥50 con confidence LOW
   ó F_evidence ≥75 con coverage <0.7
   ó conflicto de evidencia
   ó F_topic ≥70 con F_evidence <50
4) default                              → MONITOR
```

- **`momentum=null` jamás influye en DISCARD** ni baja el total (solo coverage).
- Audiencia `null` (desconocida) **no** cumple el `==0` del DISCARD — desconocer
  no es medir ausencia.
- **Nada se publica**: CREATE_CONTENT es una recomendación para revisión humana.

##6. Comportamiento con datos faltantes

| Dato ausente | Efecto |
|---|---|
| Historial momentum | factor `null` → excluido + `coverage<1` + reason `INSUFFICIENT_HISTORY` |
| Crecimiento sin medir | factor `null` + `MISSING_GROWTH` (crecimiento **medido** en0 SÍ vale0) |
| `internalMentions` null | factor `null` + `AUDIENCE_UNKNOWN` (no es "sin audiencia") |
| Sin fuentes | evidencia/topic → `null` (o DISCARD si0 fuentes) |
| Sin corpus | oportunidad=**20** (conservador, nunca excluido) |
| Fecha de publicación | sin castigo; resta clasificabilidad |

##7. Por qué el momentum NO se puede medir hoy de forma fiable

1. **Un solo snapshot**: M1 tiene UNA ejecución (19-11). Velocidad instantánea
   no es crecimiento — cualquier "crecimiento" calculado sería inventado.
2. **El schema no guarda histórico**: cada ejecución sobrescribe `lastSeenAt` e
   `internalMentions`; `TrendSource.fetchedAt` se sobrescribe (M1) — no hay
   curva temporal de ninguna métrica.
3. **Sesgo del recolector**: los papers "nuevos" aparecen porque consultamos
   PubMed con ventana de90 días — eso mide **ritmo de publicación del campo**,
   no interés de mercado. Es un proxy de actividad, no momentum real.
4. **Sin fuentes de mercado** (Google Trends sin API, Reddit sin OAuth): el
   momentum de mercado puro es inobtenible gratis en el MVP.

Por eso: `momentum=null` hasta que existan **≥2 observaciones** (requisito
`MOMENTUM_MIN_OBSERVATIONS`). Opción futura (NO implementada): tabla
`TrendObservation` con snapshots por run — requiere aprobación y migración.

##8. Tests

- `trends-evidence.test.ts` — las8 clases, orden de reglas, falsos positivos
  (`randomized order`), campos ausentes, kind, obsolescencia, conflictos.
- `trends-scoring.test.ts` — pesos=1, momentum null/renormalización, dedupe
  (URL/PMID/título), Wikipedia, tiers de credibilidad, topes [0,100],
  confidence thresholds + topes, conflicto con duplicados, idempotencia.
- `trends-recommend.test.ts` — cada restricción de CREATE_CONTENT, DISCARD sin
  momentum, INVESTIGATE, MONITOR, viral-sin-evidencia, pipeline integrado.

Activación futura (M2.2): cron `POST /api/cron/trends-score` con
`verifyCronSecret` — **no creado en M2.1**.
