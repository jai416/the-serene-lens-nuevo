# EVIDENCE-FIRST PIPELINE (M3.5.5) — Arquitectura de generación trazable

> **Problema que resuelve**: E6, E6.1 y E6.2 demostraron que el modelo
> creativo fabrica porcentajes, atribuye consejos a estudios y vincula claims
> a fuentes que no respaldan su contenido. El Numeric Guard (M3.5.1) y E5.2
> (M3.5.3) mejoraron la **detección**; esta arquitectura limita la
> **generación**: el modelo trabaja sobre un registro CERRADO de evidencia.
>
> **Principio**: la creatividad modifica la PRESENTACIÓN, nunca los hechos.

## Flujo completo

```
Stage A  Evidence Extraction        evidence-registry.ts
   sources → oraciones LITERALES del abstract con:
   evidence_id estable · sourceUrl · PMID · factStatement (literal) ·
   supportingExcerpt (±1 oración, auditable) · evidenceModel
   (HUMAN/PRECLINICAL/MIXED/UNKNOWN) · population · studyContext ·
   limitations · numericData (números literales + unidad) ·
   extractionStatus (EXTRACTED | INSUFFICIENT)
        ↓
Stage B  Evidence Registry          registry cerrado por brief
   registryId determinista · sourceUrls propietarias · byId ·
   systemLimitations (spec4.2). Los claims SOLO pueden usar hechos
   de aquí. Evidence → Source → excerpt: trazabilidad total.
        ↓
Stage C  Evidence-Constrained Gen.  content-writer.ts (única llamada Groq)
   el packet lleva el REGISTRO (no abstracts crudos): cada bloque
   [ev-id] con hecho/excerpt/números/límites. El modelo puede: hooks,
   narrativa, simplificación, secuencias, transiciones, CTA, retención.
   NO puede: inventar %/muestras/resultados/causalidad, generalizar
   poblaciones, convertir preclínico en clínico, meter consejos externos
   como resultados, alterar magnitud o significado.
        ↓
Stage D  Claim-to-Evidence Mapping  ClaimLink extendido (aditivo):
   claim · evidenceIds[] · claimType (SCIENTIFIC|GENERAL_ADVICE|
   EDITORIAL|PROMOTIONAL|CTA) · slideNumber · scope · sourceUrl ·
   validationStatus. Claims científicos SIN evidenceIds → bloqueados.
        ↓
Stage E  Claim Audit                claim-audit.ts (determinista)
   ids existentes · pertenencia al brief · números respaldados
   LITERALMENTE por la evidencia referenciada (fabricado/alterado →
   BLOCKED) · población literal · modelos PRECLINICAL/MIXED nunca
   como eficacia clínica · claims sin mapping · repeticiones ·
   slides: consejo bajo ref + números sin respaldo + cifras repetidas.
        ↓
Stage F  Advice vs Evidence         claimType separa:
   científico (con evidencia) · consejo general (sin PMID, GENERAL_
   ADVICE; médico → revisión) · editorial · promocional · CTA.
        ↓
   validateContent (E5.2 existente) + audit → estado final
```

## Compatibilidad (contratos)

- `ClaimLink.evidenceIds/claimType/slideNumber/scope/validationStatus`:
  **opcionales** — payloads legacy (E6/E6.1/E6.2) siguen funcionando.
- `ValidationResult.claimStatuses` y `.evidenceLimitations`: **opcionales**.
- `ContentDraftResult.validation`: mismos campos + los2 nuevos opcionales.
- `classifyEvidenceModel` se movió a `evidence-registry.ts` y se **re-exporta**
  desde `content-validator.ts` (API pública intacta).
- `PRECLINICAL_OVERCLAIM_RES` → ahora `CLINICAL_ASSERTION_RES` compartido
  desde el registry (mismos patrones, sin duplicación).
- Adaptador legacy: claims sin `evidenceIds` → estado `LEGACY` + issue
  `LEGACY_CLAIM_MAPPING` (INFO). **No se falsifican evidence_ids.**

## Qué se bloquea y por qué

| Issue | Sev. | Motivo |
|---|---|---|
|`EVIDENCE_NOT_FOUND`|BLOCKED|evidence_id inexistente (referencia fabricada)|
|`FOREIGN_EVIDENCE`|BLOCKED|registro/fuente de otro brief|
|`FABRICATED_NUMBER`|BLOCKED|la evidencia referenciada no contiene el número|
|`ALTERED_NUMBER`|BLOCKED|la evidencia SÍ tiene porcentajes pero distintos|
|`UNSUPPORTED_NUMBER`|BLOCKED|número sin respaldo literal en la evidencia referenciada|
|`POPULATION_ALTERED`|BLOCKED|conteo poblacional que no coincide con el literal|
|`POPULATION_UNVERIFIABLE`|NEEDS_REVIEW|claim con población pero la fuente no la declara|
|`PRECLINICAL_AS_CLINICAL`|NEEDS_REVIEW|claim clínico solo con evidencia preclínica|
|`MIXED_AS_CONCLUSIVE`|NEEDS_REVIEW|claim concluyente con evidencia mixta sin HUMAN|
|`CLAIM_NO_EVIDENCE_MAPPING`|NEEDS_REVIEW|claim científico sin ids en payload nuevo|
|`CLAIM_TYPE_MISSING` / `CLAIM_TYPE_MISMATCH` / `MEDICAL_ADVICE`|NEEDS_REVIEW|tipado Stage F|
|`ADVICE_WITH_STUDY_REF` / `SLIDE_NUMBER_UNSUPPORTED` / `REPETITIVE_NUMBER`|NEEDS_REVIEW|slides con ref: consejo/números sin respaldo, cifra repetida ≥3 slides|

**Aprobación**: `VERIFIED` del audit es solo **estructural** (ids, números,
población, modelo) — **nunca** equivale a aprobación editorial ni científica;
la revisión humana sigue siendo obligatoria.

## Limitaciones (spec4.2 — también en `REGISTRY_SYSTEM_LIMITATIONS`)

1. La extracción estructurada **no garantiza comprensión científica perfecta**.
2. Un claim puede estar **lexicalmente** relacionado con la evidencia y ser
   **semánticamente** incorrecto — el audit NO resuelve semántica con regex.
3. Un abstract incompleto puede ocultar métodos/población/resultados →
   `INSUFFICIENT`/`null`, nunca se completan vacíos.
4. `evidence_id` presente **no autoriza** aprobación automática.
5. Ante incertidumbre el sistema **degrada a NEEDS_REVIEW**.
6. Traducciones semánticamente incorrectas (p.ej. photodamage → «daño
   fotográfico») **no son detectables** por reglas deterministas.

## Evidence Budget & Preflight (M3.5.7)

El packet de M3.5.6 envió **35 evidencias completas → ~9.021 tokens** y Groq
rechazó la solicitud con **HTTP 413** (`tokens per minute (TPM): Limit 8000,
Requested 9018/9021`). Ese error es un **rate limit TPM**, no un límite de
contexto por solicitud: "Requested" es el tamaño de la solicitud (input). El
límite de contexto del modelo **no aparece en el error → no se asume**.

### Selección (compresión por selección, nunca por alteración)

- `evidence-selector.ts` → `selectEvidence(registry, brief)`: determinista.
  Reglas por claim, de más a menos fuerte:
  - **R1 NUMERIC** — números del claim presentes literalmente en `numericData`.
  - **R2 ANCHOR** — anclas neutras (UV/ZnO/50/…) presentes en el hecho.
  - **R3 TOPIC** — ≥2 tokens **no genéricos** compartidos claim↔hecho.
- Caps: `maxPerClaim=2`, `maxPerSource=2` (diversidad), `maxTotal=6`.
  Exclusión con motivo explícito: `NOT_RELEVANT_TO_ANY_CLAIM`,
  `REDUNDANT_DUPLICATE`, `PER_SOURCE_CAP`, `PER_CLAIM_CAP`, `GLOBAL_CAP`.
- El registry original queda **intacto**: los excerpts se copian literales
  (jamás se truncan), se conservan `evidence_id`, PMID, población,
  limitaciones, `numericData` y `extractionStatus`.
- Huella `reproducible` para verificar que dos ejecuciones dan el mismo packet.

### Cobertura (estructural, no semántica)

`computeEvidenceCoverage` informa claims soportados/sin soporte, fuentes
participantes, modelos representados, limitaciones activas y exclusiones
(motivo por evidencia). **Nunca aprueba contenido**: un % de cobertura alto no
sustituye la validación científica, y un claim sin evidencia degrada a
`NEEDS_REVIEW` (`EVIDENCE_COVERAGE_INCOMPLETE`) sin llamar al modelo.

### Token Budget Manager (`token-budget.ts`)

- **Sin tokenizer disponible** en el proyecto → estimación **aproximada POR
  COMPONENTES** (M3.5.8; nunca es tokenización real, sin dependencias pesadas):
  - URLs → `ceil(len/2)` · identificadores (PMIDs, `evidence_id`, SPF50) → `ceil(len/2)`
  - símbolos no alfanuméricos (⚠, →, °C, «», %) → 1 token por carácter
  - palabras (español) → `ceil(len/3)` · espacios → `ceil(len/3)`
  - `ceil` agregado por componente (un ceil por palabra inflaba el español);
    **monotonía: M3.5.8 ≥ M3.5.7 (`ceil(chars/3)`) para cualquier texto**.
  - Margen de **incertidumbre configurable** (default 10%) aplicado **solo a
    componentes inciertos** (URLs, identificadores, símbolos — cuya tasa puede
    ser superada por un tokenizador real); **no** a palabras/espacios, cuya
    tasa len/3 ya lleva ≥25% de holgura (apilar margen sobre holgura sería
    conservadurismo doble). Distinto del margen de seguridad TPM (cubre
    consumo previo de la cuota): cada uno se cuenta **una sola vez**.
- Límites conocidos: TPM=8000 (del error413 real), reserva de salida=3500
  (`WRITER_MAX_TOKENS`), margen de seguridad=10% (800).
  - `availableBudget = 8000 − 800 = 7200` (para ESTA solicitud)
  - `budgetStrict = 7200 − 3500 = 3700` (input que permite READY)
  - `estimatedTotalRequest = inputTotal + reserva` ≤ TPM ⇒ cabe
- `preflight(system, packet)` → estado:
  - **READY** `inputTotal ≤ 3700` → la llamada procede.
  - **NEEDS_REVIEW** 3700–7200 → presupuesto no verificable (depende de si la
    salida cuenta en la TPM); **no se llama a Groq** y no se reduce evidencia
    automáticamente.
  - **BLOCKED** >7200, datos de configuración inválidos o la reserva sola
    consume el presupuesto.
- En `generation.ts` el preflight corre **antes de cualquier llamada**; un
  preflight no-READY devuelve el resultado sin tocar el modelo. La cobertura
  estructural **jamás** convierte la generación en científicamente aprobada.

### Errores y reintentos (`groq-chat.ts`)

- **HTTP 413** → `NonRetryableGroqError`: error permanente de tamaño/TPM,
  **sin reintentos** (M3.5.6 reintentó3 veces idénticas).
- **HTTP 429** → rate limit temporal: sigue con backoff exponencial
  (distinguido del413).

### Medición (local, sin Groq)

- Escenario de tests: packet `brief-9169828a` → **READY** (M3.5.7: 3.067 est. ≤3.700).
- Brief real E6 (`brief-8bd7937e`, PMIDs 43047305/43048974/43049871):
  35→**6** evidencias (29 excluidas por no relevancia), 3/3 claims
  soportados, excerpts literales preservados, packet 8.495 chars →
  **NEEDS_REVIEW** en ambas versiones:
  - M3.5.7: 4.227 est. (`ceil(chars/3)`)
  - M3.5.8: base 4.757 + incertidumbre 93 (componentes inciertos) =
    **4.850 est.** (+15%)
- Escenario E5 estándar (2 fuentes sintéticas): base 3.445 + margen 74 =
  **3.519 → READY** — el pipeline sigue operativo sin forzar umbrales.
- Packet original de 35 evidencias (34.248 chars, reconstruido): estimación
  12.811 (M3.5.7) / **14.664 (M3.5.8)** frente al **dato real 9.021** del
  error413 → ambas sobreestiman (conservador) y ambas clasifican **BLOCKED**
  (9.021 > TPM 8.000: el estado es el correcto).
- Límites exactos verificados: 3.700→READY · 3.701→NEEDS_REVIEW ·
  7.200→NEEDS_REVIEW · 7.201→BLOCKED.

## Fuera de alcance de esta fase

Generación real con Groq → fase posterior con autorización explícita.
(Ninguna llamada a Groq en M3.5.7: todo lo anterior se verificó en local.)
