import fs from "node:fs"
import { pathToFileURL } from "node:url"
import { buildContentBrief, type BriefInput, type BriefSource } from "@/lib/editorial/brief"
import {
  scoreEditorialOpportunity,
  type AudienceSegment,
  type EditorialContext,
  type Format,
  type Platform,
  type TrendSignals,
} from "@/lib/editorial/scoring"
import { executeEditorialRun, type EditorialRunOutcome, type EditorialRunParams } from "@/lib/editorial/editorial-run"
import type { RawHttpResponse } from "@/lib/editorial/evaluation-pipeline"
import { defaultCustodyDir } from "@/lib/editorial/artifact-custody"
import { groqChat } from "@/lib/groq-chat"

/**
 * M3.5.25 — Runner de demostración editorial (punto de ejecución fino y SEGURO).
 *
 * Conecta el pipeline existente SIN tocar su núcleo:
 *   buildContentBrief → executeEditorialRun (custody en data/editorial-artifacts)
 *   → y, SOLO con --execute, la única llamada de red vía el cliente Groq
 *   existente (groq-chat, openai/gpt-oss-120b).
 *
 * Seguridad:
 *  - Por defecto es DRY-RUN: `generate` devuelve una respuesta local
 *    (httpCalls=0); nada contacta Groq ni ningún servicio externo sin --execute.
 *  - El modo --execute exige1-2 fuentes explícitas (--sources) para no citar
 *    fuentes de demostración en contenido real.
 *  - Nunca imprime secretos: la API key solo se lee dentro de groq-chat.
 *
 * Uso:
 *   npm run demo:editorial -- --topic="protector solar"
 *   npm run demo:editorial -- --topic="acné" --platform=INSTAGRAM \
 *     --format=CAROUSEL --audience=BEGINNER \
 *     --sources="https://pubmed…/12345/||Título de la evidencia" --execute
 *
 *   Borrador LOCAL (sin proveedor — M3.5.29): el JSON del borrador se inyecta
 *   por la MISMA entrada `generate` y recorre el pipeline REAL (contrato,
 *   auditoría, validación y custodia idénticos):
 *   npm run demo:editorial -- --topic="…" --sources="url||Título" --draft=mis-borrador.json
 *   (el archivo contiene el objeto draft: {format, slides…, cta, claimLinks}.
 *    --draft y --execute son excluyentes; ambos exigen --sources explícitas.)
 */

export const MODEL_DEFAULT = "openai/gpt-oss-120b"

export const PLATFORMS: readonly Platform[] = ["INSTAGRAM", "FACEBOOK", "PINTEREST", "WEBSITE"]
export const FORMATS: readonly Format[] = ["REEL", "CAROUSEL", "STATIC_POST", "PIN", "ARTICLE", "GUIDE"]
export const AUDIENCES: readonly AudienceSegment[] = [
  "BEGINNER",
  "ENTHUSIAST",
  "CONCRETE_CONCERN",
  "GENERAL_EDUCATION",
  "UNKNOWN",
]

/**
 * Fuentes de demostración EXPLÍITAS (1-2). Marcadas [DEMO] en el título y de
 * uso exclusivo en DRY-RUN: el modo --execute exige --sources reales.
 * La primera reutiliza el fixture de evidencia ya probado por la suite
 * (ev-70000001-0), de modo que el contrato de claims es el mismo que el
 * comprobado en editorial-run-integration.
 */
export const DEFAULT_DEMO_SOURCES: readonly BriefSource[] = [
  {
    url: "https://pubmed.ncbi.nlm.nih.gov/70000001/",
    title: "[DEMO] Ensayo controlado aleatorio de fotoprotección SPF50 (fixture de demostración)",
    publisher: "PubMed (demo)",
    kind: "paper",
    excerpt:
      "Fuente de demostración exclusivamente para DRY-RUN. Sustituir por evidencia real (paper o guía) antes de cualquier entrega a cliente.",
    publishedAt: new Date("2026-06-01"),
  },
  {
    url: "https://pubmed.ncbi.nlm.nih.gov/70000002/",
    title: "[DEMO] Revisión de cuidado básico de la piel (fixture de demostración)",
    publisher: "PubMed (demo)",
    kind: "paper",
    excerpt:
      "Segunda fuente de demostración para DRY-RUN. Sustituir por evidencia real antes de cualquier entrega a cliente.",
    publishedAt: new Date("2026-06-01"),
  },
]

export interface DemoArgs {
  topic: string
  platform: Platform
  format: Format
  audience: AudienceSegment
  /** null → en DRY-RUN se usan DEFAULT_DEMO_SOURCES; en --execute es obligatorio. */
  sources: BriefSource[] | null
  execute: boolean
  model: string
  /** null → defaultCustodyDir() = data/editorial-artifacts */
  custodyDir: string | null
  /** Ruta a un borrador JSON local (M3.5.29): sin proveedor, pipeline real. */
  draftPath: string | null
}

function flagValue(argv: string[], name: string): string | null {
  const exact = argv.find((a) => a === `--${name}`)
  if (exact !== undefined) return ""
  const withValue = argv.find((a) => a.startsWith(`--${name}=`))
  return withValue ? withValue.slice(name.length + 3) : null
}

/** "url1||Título1;;url2||Título2" →1-2 BriefSource. Lanza si el formato es inválido. */
export function parseSources(raw: string | null): BriefSource[] | null {
  if (raw === null) return null
  const entries = raw.split(";;").map((s) => s.trim()).filter(Boolean)
  if (entries.length < 1 || entries.length > 2) {
    throw new Error("--sources admite exactamente1 o2 fuentes con formato url||Título separadas por ;;")
  }
  return entries.map((entry, i) => {
    const [url, title] = entry.split("||").map((s) => s.trim())
    if (!url || !/^https?:\/\//.test(url) || !title) {
      throw new Error(`fuente #${i + 1} inválida: se esperaba url||Título con url http(s)`)
    }
    return { url, title, kind: "paper", publisher: null, excerpt: null, publishedAt: null }
  })
}

export function parseArgs(argv: string[]): DemoArgs {
  const topic = flagValue(argv, "topic")
  if (!topic || !topic.trim()) throw new Error("--topic es obligatorio (ej: --topic=\"protector solar\")")

  const platform = (flagValue(argv, "platform") || "INSTAGRAM") as Platform
  if (!PLATFORMS.includes(platform)) throw new Error(`--platform inválido: use ${PLATFORMS.join("|")}`)

  const format = (flagValue(argv, "format") || "CAROUSEL") as Format
  if (!FORMATS.includes(format)) throw new Error(`--format inválido: use ${FORMATS.join("|")}`)

  const audience = (flagValue(argv, "audience") || "BEGINNER") as AudienceSegment
  if (!AUDIENCES.includes(audience)) throw new Error(`--audience inválido: use ${AUDIENCES.join("|")}`)

  const execute = argv.includes("--execute")
  const model = flagValue(argv, "model") || MODEL_DEFAULT
  const custodyDir = flagValue(argv, "custody-dir") || null
  const draftPath = flagValue(argv, "draft") || null
  const sources = parseSources(flagValue(argv, "sources"))

  if (execute && draftPath) {
    throw new Error("--draft y --execute son excluyentes: el borrador local nunca llama a proveedores")
  }
  if ((execute || draftPath) && !sources) {
    throw new Error(`${execute ? "--execute" : "--draft"} exige --sources explícitas (1-2, formato url||Título;;…)`)
  }

  return { topic: topic.trim(), platform, format, audience, sources, execute, model, custodyDir, draftPath }
}

/** Carga un borrador local: objeto JSON estricto (el mismo que produciría el modelo). */
export function loadLocalDraft(path: string): unknown {
  if (!fs.existsSync(path)) throw new Error(`--draft: el archivo no existe: ${path}`)
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(path, "utf8"))
  } catch (e) {
    throw new Error(`--draft: JSON inválido en ${path}: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("--draft: el archivo debe contener un objeto JSON (el borrador)")
  }
  return parsed
}

/** Brief mínimo con la MISMA construcción que la suite integración (gap/context/trend/score). */
export function buildDemoBriefInput(args: DemoArgs, sources: BriefSource[]): BriefInput {
  const now = new Date()
  const gap = {
    status: "ANGLE_GAP",
    topicCoverage: "COVERED",
    reasons: ["demostración editorial M3.5.25"],
    evidence: { publicItems: [], unpublishedItems: [], guideItems: [], knowledgeItems: [], keywordItems: [] },
    demandSignal: null,
    saturation: 1,
    query: { topic: args.topic },
  } as Parameters<typeof buildContentBrief>[0]["gap"]
  const context: EditorialContext = {
    platform: args.platform,
    format: args.format,
    audience: args.audience,
    saasAngle: "ANALYZER",
    freshness: { kind: "EVERGREEN" },
    now,
  }
  const trend: TrendSignals = {
    evidence: 65,
    confidence: "HIGH",
    conflict: false,
    action: "MONITOR",
    evidenceClass: "RCT",
  }
  const score = scoreEditorialOpportunity(gap, context, trend)
  return { gap, context, score, trend, sources, now }
}

/**
 * Payload DRY-RUN: replica la estructura del fixture probado por
 * editorial-run-integration (NEEDS_REVIEW con claims trazados a la fuente1),
 * de modo que recorre el pipeline completo SIN red.
 */
function dryRunDraft(format: Format, sourceUrl: string): unknown {
  const claim = "Los protectores solares no bloquean toda la radiación UV según los estudios revisados."
  return {
    format,
    slides: [
      {
        number: 1,
        title: "Protección diaria",
        text: "La protección UV es el primer paso de una rutina de cuidado de la piel.",
        objective: "introductorio",
        visualIdea: "imagen de portada",
      },
      {
        number: 2,
        title: "Lo que dice la ciencia",
        text: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.",
        objective: "evidencia",
        visualIdea: "gráfico de datos",
        scientificRef: sourceUrl,
      },
      {
        number: 3,
        title: "Resumen",
        text: "Ningún filtro bloquea el100% de los rayos UV: la protección es diaria y constante.",
        objective: "cierre",
        visualIdea: "resumen visual",
      },
    ],
    cta: null,
    claimLinks: [
      {
        claim,
        evidenceIds: ["ev-70000001-0"],
        claimType: "SCIENTIFIC",
        slideNumber: 2,
        scope: "Ensayo controlado aleatorio en40 pacientes con dermatitis",
        sourceUrl,
      },
    ],
  }
}

function envelope(content: string, model: string, id: string, httpCalls: number, latencyMs: number): RawHttpResponse {
  return {
    httpStatus: 200,
    bodyText: JSON.stringify({
      model,
      choices: [{ index: 0, message: { role: "assistant", content, finish_reason: "stop" } }],
      x_groq: { id },
    }),
    model,
    usage: null,
    latencyMs,
    httpCalls,
  }
}

/** ÚNICA salida de red del runner — y solo si execute=true. */
function makeGenerate(execute: boolean, format: Format): EditorialRunParams["generate"] {
  if (!execute) {
    const sourceUrl = DEFAULT_DEMO_SOURCES[0].url
    const content = JSON.stringify(dryRunDraft(format, sourceUrl))
    return async () => envelope(content, "dry-run-local", "req_dry_run_local", 0, 0)
  }
  return async ({ system, packet }) => {
    const started = Date.now()
    const content = await groqChat([
      { role: "system", content: system },
      { role: "user", content: packet },
    ])
    return envelope(content, MODEL_DEFAULT, "req_demo_runner", 1, Date.now() - started)
  }
}

/** Entrada de borrador LOCAL (M3.5.29): envuelve el draft en la MISMA forma
 *  que respondería el proveedor — sin red, httpCalls=0, modelo "local-manual". */
function makeLocalGenerate(draft: unknown): EditorialRunParams["generate"] {
  const content = JSON.stringify(draft)
  return async () => envelope(content, "local-manual", "req_local_manual", 0, 0)
}

export interface DemoResult {
  mode: "DRY-RUN" | "EXECUTE" | "LOCAL"
  args: DemoArgs
  outcome: EditorialRunOutcome
}

export async function runDemo(args: DemoArgs): Promise<DemoResult> {
  const draft = args.draftPath ? loadLocalDraft(args.draftPath) : null
  const sources: BriefSource[] = args.sources ?? [...DEFAULT_DEMO_SOURCES]
  const briefInput = buildDemoBriefInput(args, sources)
  const brief = buildContentBrief(briefInput)
  const generate = draft !== null ? makeLocalGenerate(draft) : makeGenerate(args.execute, args.format)
  // Provenance honesta por modo (M3.5.29 §5): IA vs manual vs placeholder
  const model = draft !== null ? "local-manual" : args.execute ? args.model : "dry-run-local"
  const custodyDir = args.custodyDir ?? defaultCustodyDir()

  const outcome = await executeEditorialRun({
    brief,
    sources,
    model,
    generate,
    custody: { dir: custodyDir },
  })

  const mode: DemoResult["mode"] = draft !== null ? "LOCAL" : args.execute ? "EXECUTE" : "DRY-RUN"
  return { mode, args, outcome }
}

/** Resumen sin secretos: solo estado, rutas y metadatos de custodia. */
export function summarize(result: DemoResult): string {
  const { outcome, args, mode } = result
  const manifest = outcome.manifest
  const lines: string[] = [
    "=== DEMO EDITORIAL (M3.5.25 / M3.5.29) ===",
    `Modo: ${mode}`,
    // Diferenciación de procedencia (M3.5.29 §5): IA vs manual vs placeholder
    `Origen: ${mode === "LOCAL" ? "MANUAL — borrador local inyectado (sin proveedor)" : mode === "EXECUTE" ? `IA — Groq ${args.model}` : "DRY-RUN — placeholder local (sin proveedor)"}`,
    `Contenido: ${outcome.pipeline.finalState}${outcome.pipeline.failure ? ` (${outcome.pipeline.failure})` : ""} · etapa: ${outcome.pipeline.stage}`,
    ...(outcome.pipeline.validation
      ? [`Validación: status=${outcome.pipeline.validation.status} · passed=${outcome.pipeline.validation.passed} · issues=${Array.isArray(outcome.pipeline.validation.issues) ? outcome.pipeline.validation.issues.length : 0}`]
      : []),
    `Tema: ${args.topic} · Plataforma: ${args.platform} · Formato: ${args.format} · Audiencia: ${args.audience}`,
    `Preflight: ${outcome.preflightState} · Packet: ${outcome.packetFingerprint.slice(0, 12)}…`,
    `Custody: runId=${outcome.session.runId} briefId=${outcome.session.briefId} · modelo=${outcome.manifest?.model ?? args.model}`,
    `Directorio: ${outcome.session.runDir}`,
  ]
  if (manifest) {
    lines.push(
      `Estado final: ${manifest.finalState ?? "(sin finalState)"} · persistencia: ${manifest.persistenceState} · verificación: ${manifest.verificationState}`,
      `Artefactos (${manifest.artifacts.length}):`,
      ...manifest.artifacts.map((a) => `  - ${a.kind}: ${a.file} (${a.bytes} B, sha256 ${a.sha256.slice(0, 12)}…)`)
    )
    if (manifest.errors.length) lines.push(`Errores de custodia: ${manifest.errors.join(" | ")}`)
  } else {
    lines.push(`MANIFEST NO DISPONIBLE: ${outcome.finalizeError ?? "(motivo desconocido)"}`)
  }
  if (outcome.finalizeError) lines.push(`finalizeError: ${outcome.finalizeError}`)
  if (mode === "DRY-RUN") {
    lines.push("Siguiente paso (contenido real): añada fuentes reales y --execute, p. ej.:")
    lines.push('  --sources="https://…||Título de la evidencia;;https://…||Segunda fuente" --execute')
  }
  return lines.join("\n")
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  try {
    const args = parseArgs(argv)
    const result = await runDemo(args)
    console.log(summarize(result))
    return 0
  } catch (e) {
    console.error(`DEMO-EDITORIAL ERROR: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
}

// Ejecución directa SOLO al invocar el script (al importarlo en tests no corre).
const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  main().then((code) => process.exit(code))
}
