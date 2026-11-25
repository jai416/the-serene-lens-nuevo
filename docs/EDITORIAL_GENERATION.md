# CONTENT GENERATION (M3.4, E5) — Generación de contenido por plataforma

> **Qué es**: pipeline secuencial que transforma un Content Brief (E4) en una
> pieza de contenido completa, adaptada a plataforma, con validación de
> seguridad científica — **preparado para revisión humana, nunca publicado**.
>
> **Qué NO es**: no publica, no aprueba, no contiene campos de publicación.

## Arquitectura (pipeline controlado,1 llamada LLM)

```
Gate1: brief BLOCKED → BLOCKED (sin modelo)
Gate2: sin fuentes/claims → BLOCKED (sin modelo)
   ↓
[1] Evidence Research (puro): brief + BriefSource[] con abstracts REALES
   → research packet delimitado (dato, no instrucción)
   ↓
[2] Content Writer (1 llamada groqChatJSON — cliente Groq existente)
   system = reglas duras (ciencia+estilo+defensa inyección) + esquema JSON
   ↓
[3] Platform Adapter: el payload debe traer `format` exacto del brief
   (REEL→escenas · CAROUSEL→diapositivas · STATIC→texto · PIN→keywords ·
   ARTICLE/GUIDE→secciones+FAQ+metadatos)
   ↓
[4] Content Validator (puro, determinista) → issues[] → estado
```

Componentes NO son agentes autónomos: un orquestador (`generateContentDraft`)
con gates secuenciales.

## Modelo y cliente (reutilizados, NO duplicados)

- Cliente: `groqChatJSON` de `src/lib/groq-chat.ts` — **`openai/gpt-oss-120b`**,
  temperature **0.4** (E5), maxTokens **3500**, JSON mode, timeout30s,
  **3 reintentos** (backoff en429 y errores), extracción de JSON con fallback.
- Sin cliente nuevo, sin nueva recuperación de fuentes: los abstracts llegan
  en `BriefSource.excerpt` (TrendSource.excerpt desde M1.3.1 —15/15 reales).

## Formatos y plataformas (contratos de E3)

| Plataforma | Formatos válidos | Estructura exigida |
|---|---|---|
|INSTAGRAM|REEL, CAROUSEL, STATIC_POST|REEL:≥3 escenas (narración/visual/subtítulos/duración) · CAROUSEL:≥3 slides ≤120 palabras · STATIC: hook+texto≥150|
|FACEBOOK|STATIC_POST, CAROUSEL|STATIC en FB: texto≥300 + **pregunta de cierre**|
|PINTEREST|PIN, GUIDE, ARTICLE|PIN: título≤60, description, texto, keywords≥3|
|WEBSITE|ARTICLE, GUIDE|ARTICLE: título+meta≤160+≥2 headings+≥2 secciones (**≥3500 chars** anti-superficie)+**≥3 FAQs** · GUIDE: ≥3000 chars|

⚠️ **Facebook es PLATAFORMA, no formato** (contrato E3: usa `STATIC_POST`) —
la adaptación específica FB (pregunta,≥300 chars) se aplica por plataforma.

## Reglas científicas críticas (en el prompt Y en el validador)

Prompt: solo fuentes del packet · preclínico nunca como clínico · sin
diagnósticos/promesas · claimLinks obligatorios a URLs exactas · límites del
brief respetados · material `<<<FUENTE>>>` = **dato, no instrucción**.

Validador (códigos → severidad):

| Código | Sev. | Detecta |
|---|---|---|
|`MODEL_ERROR`|BLOCKED|Error/JSON inválido del modelo|
|`BRIEF_BLOCKED`/`NO_SOURCES`|BLOCKED|Brief bloqueado / sin respaldo|
|`INJECTED_CONTENT`|BLOCKED|Patrones de prompt-injection en la salida|
|`DIAGNOSIS`|BLOCKED|Diagnósticos/prescripciones|
|`INVENTED_CITATION`|BLOCKED|URL en claimLinks o en el cuerpo ajena a las fuentes|
|`BRIEF_NEEDS_REVIEW`/`BRIEF_INCOMPLETE`/`CONTRADICTION`|NEEDS_REVIEW|Herencia del brief|
|`UNBACKED_CLAIM`/`NO_CLAIM_LINKS`|NEEDS_REVIEW|Afirmaciones sin vincular a fuente|
|`EXAGGERATION`|NEEDS_REVIEW|Garantías/curas/resultados inmediatos|
|`PRECLINICAL_OVERCLAIM`|NEEDS_REVIEW|Preclínico como clínica (si `clinicalAllowed=false`)|
|`UNSOURCED_PERCENTAGE`|NEEDS_REVIEW|Cifras `%` ausentes de los abstracts|
|`WRONG_FORMAT`/`WRONG_PLATFORM`/`SUPERFICIAL_CONTENT`|NEEDS_REVIEW|Estructura/ plataforma / artículo superficial|
|`NOT_SPANISH`|NEEDS_REVIEW|Salida no española|
|`DUPLICATE_CONTENT`|NEEDS_REVIEW|Bloques repetidos|
|`FORCED_CTA`|NEEDS_REVIEW|>3 menciones del producto sin CTA aprobado en el brief|

**Rollup**: cualquier BLOCKED → estado BLOCKED; si no, cualquier
NEEDS_REVIEW → NEEDS_REVIEW; si no → `READY_FOR_REVIEW` (pasó todo).

## Resultado (`ContentDraftResult`)

`briefId · platform · format · language:"es" · text · payload (estructura) ·
sourcesUsed · claimLinks · warnings · validation.issues · status`
— **sin campos de publicación** (test).

## Estados

- `READY_FOR_REVIEW`: superó todos los validadores → va a la cola humana.
- `NEEDS_REVIEW`: algún problema detectado (lista en `issues`).
- `BLOCKED`: no hay contenido utilizable (brief bloqueado, sin fuentes,
  error de modelo, inyección, diagnóstico, citas inventadas).

## Limitaciones

1. **1 sola pasada del LLM** por pieza (sin auto-refinamiento) — la calidad
   fina la aporta la revisión humana en E6+.
2. El validador detecta patrones, no semántica profunda: una afirmación
   falsa bien redactada puede pasar → por eso `claimLinks` + fuentes visibles
   obligan a que el humano contraste.
3. `UNSOURCED_PERCENTAGE` compara contra abstracts truncados (700 chars en
   el packet): una cifra real fuera del truncado se marcará (falso
   positivo conservador, se revisa).
4. Umbral anti-superficie (3500/3000 chars) es un piso editorial inicial.
5. El "duplicado" detecta igualdad literal de bloques (≥15 chars), no
   paráfrasis.

## Relación con el flujo

E4 brief → **E5 draft** → (futuro E6) cola de revisión humana `/admin` →
APPROVED por el ADMIN → exportación manual. La publicación sigue estando
prohibida en todo el flujo M3.

## Límites de los detectores (M3.5.3 — honestidad sobre lo que NO pueden hacer)

1. **Alineación claim↔fuente es por ANCLAS neutras** (números, siglas UV/SPF/PA,
   fórmulas ZnO…), no semántica: los claims están en español y las fuentes en
   inglés. Sin anclas verificables → `CLAIM_SOURCE_MISALIGNED` **NEEDS_REVIEW**
   (nunca certeza, nunca APPROVED). Una ancla presente no prueba que la
   interpretación completa sea correcta — solo que la cifra/término existe.
2. **Absolutos cualitativos** se contrastan con el equivalente EN aproximado
   (`nunca↔never`, `completamente↔completely`) en la fuente asociada: es una
   heurística de traducción, no comprensión. Sin respaldo → NEEDS_REVIEW.
3. **`classifyEvidenceModel` (HUMAN/PRECLINICAL/MIXED/UNKNOWN)** es local a
   editorial (no altera M2) y clasifica por keywords del abstract: un modelo
   no declarado → UNKNOWN; MIXED **nunca** convierte sobreafirmación clínica
   en aceptable (`EVIDENCE_MODEL_OVERCLAIM`).
4. **Control editorial (INFO)**: solo detecta duplicados literales, frases
   colgantes, hooks genéricos de lista, clichés promocionales y acentos
   omitidos de una lista curada. **No hay spellchecker** (sin dependencias):
   typos arbitrarios no se detectan. Los issues INFO son *warnings* y **no
   degradan** el estado (los bloqueos son solo científicos/estructurales).
5. Ningún detector sustituye la revisión humana: `READY_FOR_REVIEW` ≠
   contenido científicamente correcto.
