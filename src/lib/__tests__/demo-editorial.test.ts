import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/**
 * M3.5.25 — Pruebas del runner de demostración editorial.
 * TODO mockeado: NINGUNA llamada externa (groqChat simulado), custodia real
 * pero efímera bajo data/editorial-artifacts/ (limpiada al terminar).
 */

vi.mock("@/lib/groq-chat", () => ({
  groqChat: vi.fn(async () =>
    JSON.stringify({
      format: "CAROUSEL",
      slides: [
        { number: 1, title: "Protección diaria", text: "La protección UV es el primer paso de una rutina de cuidado de la piel.", objective: "introductorio", visualIdea: "portada" },
        { number: 2, title: "Lo que dice la ciencia", text: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.", objective: "evidencia", visualIdea: "gráfico", scientificRef: "https://pubmed.ncbi.nlm.nih.gov/70000001/" },
        { number: 3, title: "Resumen", text: "Ningún filtro bloquea el100% de los rayos UV: la protección es diaria y constante.", objective: "cierre", visualIdea: "resumen" },
      ],
      cta: null,
      claimLinks: [
        {
          claim: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.",
          evidenceIds: ["ev-70000001-0"],
          claimType: "SCIENTIFIC",
          slideNumber: 2,
          scope: "Ensayo controlado aleatorio en40 pacientes con dermatitis",
          sourceUrl: "https://pubmed.ncbi.nlm.nih.gov/70000001/",
        },
      ],
    })
  ),
  groqChatJSON: vi.fn(async () => ({})),
}))

import { groqChat } from "@/lib/groq-chat"
import {
  parseArgs,
  parseSources,
  runDemo,
  summarize,
  main,
  loadLocalDraft,
  DEFAULT_DEMO_SOURCES,
  MODEL_DEFAULT,
  type DemoArgs,
} from "../../../scripts/demo-editorial"

const groqMock = vi.mocked(groqChat)
const runDirs: string[] = []

function baseArgs(over: Partial<DemoArgs> = {}): DemoArgs {
  return {
    topic: "protector solar",
    platform: "INSTAGRAM",
    format: "CAROUSEL",
    audience: "BEGINNER",
    sources: null,
    execute: false,
    model: MODEL_DEFAULT,
    custodyDir: null,
    draftPath: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  // custodia SIEMPRE al default del proyecto dentro de estas pruebas
  delete process.env.EDITORIAL_CUSTODY_DIR
})

afterEach(() => {
  for (const d of runDirs.splice(0)) {
    try {
      fs.chmodSync(d, 0o700)
      for (const e of fs.readdirSync(d)) {
        try {
          fs.chmodSync(path.join(d, e), 0o700)
        } catch {
          /* archivo normal */
        }
      }
    } catch {
      /* mejor esfuerzo */
    }
    fs.rmSync(d, { recursive: true, force: true })
  }
})

describe("demo-editorial · parseArgs", () => {
  it("topic obligatorio; por defecto INSTAGRAM/CAROUSEL/BEGINNER, DRY-RUN, sin fuentes", () => {
    const a = parseArgs(["--topic=acné"])
    expect(a.topic).toBe("acné")
    expect(a.platform).toBe("INSTAGRAM")
    expect(a.format).toBe("CAROUSEL")
    expect(a.audience).toBe("BEGINNER")
    expect(a.execute).toBe(false)
    expect(a.sources).toBeNull()
    expect(a.model).toBe(MODEL_DEFAULT)
  })

  it("rechaza topic ausente, plataforma/formato/audiencia inválidos", () => {
    expect(() => parseArgs([])).toThrow(/--topic/)
    expect(() => parseArgs(["--topic=x", "--platform=TWITTER"])).toThrow(/--platform/)
    expect(() => parseArgs(["--topic=x", "--format=STORY"])).toThrow(/--format/)
    expect(() => parseArgs(["--topic=x", "--audience=EXPERT"])).toThrow(/--audience/)
  })

  it("--execute sin --sources → error (no se citan fuentes demo en contenido real)", () => {
    expect(() => parseArgs(["--topic=x", "--execute"])).toThrow(/--sources/)
  })

  it("--sources admite exactamente1-2 pares url||Título", () => {
    expect(() => parseSources("sin-separador")).toThrow(/url\|\|Título/)
    expect(() => parseSources("u||t;;u2||t2;;u3||t3")).toThrow(/exactamente1 o2/)
    expect(() => parseSources("ftp://mal||Título")).toThrow(/url http/)
    const one = parseSources("https://a.org/x||Título A")
    expect(one).toHaveLength(1)
    const two = parseSources("https://a.org/x||Título A;;https://b.org/y||Título B")
    expect(two).toHaveLength(2)
    expect(two?.[1].url).toBe("https://b.org/y")
    expect(parseSources(null)).toBeNull()
  })
})

describe("demo-editorial · runDemo (custodia real, Groq mockeado)", () => {
  it("DRY-RUN: sin llamada a Groq, artefactos bajo data/editorial-artifacts/ y manifest completo", async () => {
    const res = await runDemo(baseArgs())
    runDirs.push(res.outcome.session.runDir)

    expect(res.mode).toBe("DRY-RUN")
    expect(groqMock).not.toHaveBeenCalled() //0 red en modo por defecto

    const dir = res.outcome.session.runDir.replace(/\\/g, "/")
    expect(dir).toContain("data/editorial-artifacts")

    const manifest = res.outcome.manifest
    expect(manifest).not.toBeNull()
    expect(manifest!.artifacts.length).toBeGreaterThan(0)
    expect(manifest!.persistenceState).toBe("COMPLETE")
    for (const a of manifest!.artifacts) {
      const p = path.isAbsolute(a.file) ? a.file : path.join(res.outcome.session.runDir, a.file)
      expect(fs.existsSync(p), `artefacto ausente: ${a.kind}`).toBe(true)
    }

    const out = summarize(res)
    expect(out).toContain("DRY-RUN")
    expect(out).toContain(res.outcome.session.runDir)
    if (process.env.GROQ_API_KEY) expect(out).not.toContain(process.env.GROQ_API_KEY)
  })

  it("EXECUTE (con fuentes explícitas): groqChat se invoca EXACTAMENTE una vez con system+packet", async () => {
    const res = await runDemo(
      baseArgs({ execute: true, sources: [...DEFAULT_DEMO_SOURCES] })
    )
    runDirs.push(res.outcome.session.runDir)

    expect(res.mode).toBe("EXECUTE")
    expect(groqMock).toHaveBeenCalledTimes(1)
    const msgs = groqMock.mock.calls[0][0] as { role: string; content: string }[]
    expect(msgs.map((m) => m.role)).toEqual(["system", "user"])
    expect(msgs[1].content.length).toBeGreaterThan(0)

    const dir = res.outcome.session.runDir.replace(/\\/g, "/")
    expect(dir).toContain("data/editorial-artifacts")
    expect(res.outcome.manifest).not.toBeNull()
    expect(res.outcome.manifest!.artifacts.length).toBeGreaterThan(0)
  },30000)

  it("main(): error de argumentos → código1 sin ejecutar nada", async () => {
    expect(await main(["--platform=TWITTER"])).toBe(1)
    expect(groqMock).not.toHaveBeenCalled()
  })
})

// ── M3.5.29 — borrador local (sin proveedor, pipeline REAL) ────────────────

describe("demo-editorial · borrador local --draft", () => {
  const tmpDirs: string[] = []
  const writeDraft = (obj: unknown): string => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "draft-local-"))
    tmpDirs.push(d)
    const p = path.join(d, "draft.json")
    fs.writeFileSync(p, typeof obj === "string" ? obj : JSON.stringify(obj))
    return p
  }

  afterEach(() => {
    for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  it("parseArgs: --draft y --execute excluyentes; --draft exige --sources", () => {
    expect(() => parseArgs(["--topic=x", "--draft=a.json", "--execute", "--sources=https://a.org/x||Título"])).toThrow(/excluyentes/)
    expect(() => parseArgs(["--topic=x", "--draft=a.json"])).toThrow(/--sources/)
    expect(parseArgs(["--topic=x", "--draft=a.json", "--sources=https://a.org/x||Título"]).draftPath).toBe("a.json")
  })

  it("loadLocalDraft: archivo ausente / JSON inválido / no-objeto → errores claros", () => {
    expect(() => loadLocalDraft("/no/existe.json")).toThrow(/no existe/)
    expect(() => loadLocalDraft(writeDraft("esto no es json {"))).toThrow(/JSON inválido/)
    expect(() => loadLocalDraft(writeDraft([1, 2]))).toThrow(/objeto JSON/)
    expect(typeof loadLocalDraft(writeDraft({ format: "CAROUSEL" }))).toBe("object")
  })

  it("LOCAL con draft VÁLIDO: sin Groq, custodia local-manual y contrato que ACEPTA el contenido manual", async () => {
    const validDraft = {
      format: "CAROUSEL",
      slides: [
        { number: 1, title: "Protección diaria", text: "La protección UV es el primer paso de una rutina de cuidado de la piel.", objective: "intro", visualIdea: "portada", scientificRef: "" },
        { number: 2, title: "Lo que dice la ciencia", text: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.", objective: "evidencia", visualIdea: "gráfico", scientificRef: "https://pubmed.ncbi.nlm.nih.gov/70000001/" },
        { number: 3, title: "Resumen", text: "Ningún filtro bloquea el100% de los rayos UV: la protección es diaria y constante.", objective: "cierre", visualIdea: "resumen", scientificRef: "" },
      ],
      cta: "Guarda esta publicación y consulta a un profesional si tienes dudas.",
      claimLinks: [
        {
          claim: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.",
          evidenceIds: ["ev-70000001-0"],
          claimType: "SCIENTIFIC",
          slideNumber: 2,
          scope: "Ensayo controlado aleatorio en40 pacientes con dermatitis",
          sourceUrl: "https://pubmed.ncbi.nlm.nih.gov/70000001/",
        },
      ],
    }
    const draftPath = writeDraft(validDraft)
    const res = await runDemo(baseArgs({ draftPath, sources: [...DEFAULT_DEMO_SOURCES] }))
    runDirs.push(res.outcome.session.runDir)

    expect(res.mode).toBe("LOCAL")
    expect(groqMock).not.toHaveBeenCalled() //0 proveedores
    // procedencia: modelo del manifiesto = local-manual
    expect(res.outcome.manifest!.model).toBe("local-manual")
    // el contrato REAL aceptó el contenido manual (ningún FailureCode)
    expect(["COMPLETE", "NEEDS_REVIEW", "READY_FOR_REVIEW"]).toContain(res.outcome.pipeline.finalState)
    expect(res.outcome.pipeline.stage).not.toBe("GENERATION_FAILED")
    // artefactos bajo data/editorial-artifacts/
    expect(res.outcome.session.runDir.replace(/\\/g, "/")).toContain("data/editorial-artifacts")
    expect(res.outcome.manifest!.artifacts.length).toBeGreaterThan(0)
    // resumen diferencia origen/contenido/validación
    const out = summarize(res)
    expect(out).toContain("MANUAL")
    expect(out).toContain("Contenido:")
    expect(out).toContain("local-manual")
  }, 30000)

  it("LOCAL con draft INVÁLIDO (reproducción M3.5.26): el contrato aplica IGUAL → SCHEMA_FAILED con6 issues", async () => {
    const slides6 = [1, 2, 3, 4, 5, 6].map((n) => ({ number: n, title: `s${n}`, text: `texto ${n}`, objective: "x", visualIdea: "y", scientificRef: "" }))
    const badGeneral = (slide: number) => ({
      claim: `Consejo general del slide ${slide}`,
      evidenceIds: [],
      claimType: "GENERAL_ADVICE",
      slideNumber: slide,
      scope: "",
      sourceUrl: "",
    })
    const invalidDraft = {
      format: "CAROUSEL",
      slides: slides6,
      cta: "Guarda la publicación.",
      claimLinks: [
        {
          claim: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.",
          evidenceIds: ["ev-70000001-0"],
          claimType: "SCIENTIFIC",
          slideNumber: 3,
          scope: "Ensayo controlado aleatorio en40 pacientes con dermatitis",
          sourceUrl: "https://pubmed.ncbi.nlm.nih.gov/70000001/",
        },
        badGeneral(4),
        badGeneral(5),
        badGeneral(6),
      ],
    }
    const draftPath = writeDraft(invalidDraft)
    const res = await runDemo(baseArgs({ draftPath, sources: [...DEFAULT_DEMO_SOURCES] }))
    runDirs.push(res.outcome.session.runDir)

    expect(res.mode).toBe("LOCAL")
    expect(groqMock).not.toHaveBeenCalled()
    // el contrato NO se debilitó para contenido manual
    expect(res.outcome.pipeline.finalState).toBe("SCHEMA_FAILED")
    expect(res.outcome.pipeline.schemaIssues).toHaveLength(6)
    const out = summarize(res)
    expect(out).toContain("SCHEMA_FAILED")
  }, 30000)

  it("procedencia diferenciada en los3 modos (manifiesto): dry-run-local vs local-manual", async () => {
    // DRY-RUN (placeholder)
    const dry = await runDemo(baseArgs())
    runDirs.push(dry.outcome.session.runDir)
    expect(dry.mode).toBe("DRY-RUN")
    expect(dry.outcome.manifest!.model).toBe("dry-run-local")
    expect(summarize(dry)).toContain("placeholder local")
    // LOCAL (borrador)
    const draftPath = writeDraft({ format: "CAROUSEL", slides: [{ number: 1, title: "t", text: "x", objective: "o", visualIdea: "v", scientificRef: "" }], cta: null, claimLinks: [] })
    const loc = await runDemo(baseArgs({ draftPath, sources: [...DEFAULT_DEMO_SOURCES] }))
    runDirs.push(loc.outcome.session.runDir)
    expect(loc.outcome.manifest!.model).toBe("local-manual")
    // (el modo EXECUTE con IA usaría args.model=openai/gpt-oss-120b — sin llamarlo aquí)
  }, 30000)
})
