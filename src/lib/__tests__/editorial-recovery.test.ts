import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { persistJsonArtifact } from "@/lib/editorial/artifact-store"
import {
  runEvaluationPipeline,
  type EvaluationDeps,
  type RawHttpResponse,
} from "@/lib/editorial/evaluation-pipeline"

// ── Respuesta cruda de ejemplo (el shape que Groq devolvió en M3.5.9) ─────
const RAW: RawHttpResponse = {
  httpStatus: 200,
  bodyText: JSON.stringify({ choices: [{ message: { content: '{"format":"CAROUSEL","slides":[]}' } }], usage: { prompt_tokens: 4850, completion_tokens: 912, total_tokens: 5762 } }),
  model: "openai/gpt-oss-120b",
  usage: { prompt_tokens: 4850, completion_tokens: 912, total_tokens: 5762 },
  latencyMs: 4321,
  httpCalls: 1,
}

const dirs: string[] = []
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "m3510-"))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

// ── artifact-store: atómico, único, sin sobrescritura ──────────────────────

describe("artifact-store — persistencia atómica sin sobrescritura", () => {
  it("persiste completo, conserva usage y NO sobrescribe resultados anteriores", () => {
    const dir = tmpDir()
    const a = persistJsonArtifact(dir, "raw", RAW)
    const b = persistJsonArtifact(dir, "raw", RAW)
    expect(a.path).not.toBe(b.path) // artefactos independientes por ejecución
    expect(a.runId).not.toBe(b.runId)
    const parsed = JSON.parse(fs.readFileSync(a.path, "utf8"))
    expect(parsed.usage).toEqual(RAW.usage) // usage conservado
    expect(parsed.bodyText).toBe(RAW.bodyText) // bruto íntegro
    expect(fs.existsSync(b.path)).toBe(true)
    expect(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toHaveLength(0) // sin parciales
  })

  it("si la persistencia falla, lanza (el llamador debe detenerse)", () => {
    const fileAsDir = path.join(tmpDir(), "no-dir")
    fs.writeFileSync(fileAsDir, "x")
    expect(() => persistJsonArtifact(fileAsDir, "raw", RAW)).toThrow()
  })
})

// ── evaluation-pipeline: orden y fallos por etapa ──────────────────────────

interface DepsOptions {
  dir: string
  order: string[]
  generateImpl?: () => Promise<RawHttpResponse>
  persistRawImpl?: () => never
  parseImpl?: (raw: RawHttpResponse) => unknown
  schemaCheckImpl?: (draft: unknown) => unknown[]
  auditImpl?: (draft: unknown) => unknown
  validateImpl?: (draft: unknown) => unknown
  persistResultImpl?: () => never
}

function makeDeps(o: DepsOptions): EvaluationDeps<unknown, unknown, unknown> {
  return {
    generate: async () => {
      o.order.push("generate")
      return o.generateImpl ? o.generateImpl() : RAW
    },
    persistRaw: (raw) => {
      o.order.push("persistRaw")
      if (o.persistRawImpl) o.persistRawImpl()
      return persistJsonArtifact(o.dir, "raw", raw)
    },
    parse: (raw) => {
      o.order.push("parse")
      if (o.parseImpl) return o.parseImpl(raw)
      return JSON.parse(raw.bodyText)
    },
    schemaCheck: o.schemaCheckImpl
      ? (draft) => {
          o.order.push("schemaCheck")
          return o.schemaCheckImpl!(draft)
        }
      : undefined,
    audit: (draft) => {
      o.order.push("audit")
      if (o.auditImpl) return o.auditImpl(draft)
      return { claimStatuses: [] }
    },
    validate: (draft) => {
      o.order.push("validate")
      if (o.validateImpl) return o.validateImpl(draft)
      return { status: "NEEDS_REVIEW", issues: [] }
    },
    persistResult: (result) => {
      o.order.push("persistResult")
      if (o.persistResultImpl) o.persistResultImpl()
      return persistJsonArtifact(o.dir, "result", { final: true, hasDraft: result.draft !== undefined })
    },
  }
}

describe("evaluation-pipeline — orden obligatorio y fallos por etapa", () => {
  it("orden completo: generate → persistRaw → parse → audit → validate → persistResult", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const r = await runEvaluationPipeline(makeDeps({ dir, order }))
    expect(order).toEqual(["generate", "persistRaw", "parse", "audit", "validate", "persistResult"])
    expect(r.stage).toBe("COMPLETE")
    expect(r.finalState).toBe("NEEDS_REVIEW") // hereda el estado del validador
    expect(r.rawPath && fs.existsSync(r.rawPath)).toBe(true)
    expect(r.resultPath && fs.existsSync(r.resultPath)).toBe(true)
    expect(r.raw?.usage?.total_tokens).toBe(5762)
  })

  it("REPRODUCE EL INCIDENTE M3.5.9: el validator lanza → VALIDATION_FAILED pero el bruto YA estaba persistido", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const deps = makeDeps({
      dir,
      order,
      validateImpl: () => {
        throw new TypeError("Cannot read properties of undefined (reading 'match')")
      },
    })
    // dentro de validate, el artefacto bruto debe existir YA (persistencia antes de validación)
    const spyDeps: typeof deps = { ...deps }
    const origValidate = deps.validate
    spyDeps.validate = (d) => {
      const before = fs.readdirSync(dir).filter((f) => f.startsWith("raw-"))
      expect(before.length).toBe(1) // persistencia completada ANTES de validar
      return origValidate(d)
    }
    const r = await runEvaluationPipeline(spyDeps)
    expect(r.failure).toBe("VALIDATION_FAILED")
    expect(r.finalState).toBe("VALIDATION_FAILED")
    expect(r.stage).toBe("STOPPED")
    // el artefacto bruto permanece recuperable, con usage y cuerpo completos
    expect(r.rawPath && fs.existsSync(r.rawPath)).toBe(true)
    const stored = JSON.parse(fs.readFileSync(r.rawPath!, "utf8"))
    expect(stored.bodyText).toBe(RAW.bodyText)
    expect(stored.usage.total_tokens).toBe(5762)
    expect(r.error?.stage).toBe("VALIDATED")
    expect(r.error?.message).toContain("Cannot read properties")
  })

  it("audit lanza → AUDIT_FAILED: bruto y draft conservados, validate NO se ejecuta", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, auditImpl: () => { throw new Error("audit boom") } })
    )
    expect(r.failure).toBe("AUDIT_FAILED")
    expect(r.draft).toBeDefined() // draft recuperable
    expect(r.rawPath && fs.existsSync(r.rawPath)).toBe(true)
    expect(order).not.toContain("validate")
    expect(order).toContain("parse")
  })

  it("parser falla → PARSE_FAILED: el bruto permanece guardado (sin relleno)", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, parseImpl: () => { throw new Error("No se pudo parsear la respuesta") } })
    )
    expect(r.failure).toBe("PARSE_FAILED")
    expect(r.rawPath && fs.existsSync(r.rawPath)).toBe(true)
    const stored = JSON.parse(fs.readFileSync(r.rawPath!, "utf8"))
    expect(stored.bodyText).toBe(RAW.bodyText)
    expect(order).not.toContain("audit")
    expect(r.draft).toBeUndefined()
  })

  it("persistencia del bruto falla → PERSISTENCE_FAILED y STOP (parse NO se ejecuta)", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, persistRawImpl: () => { throw new Error("disco lleno") } })
    )
    expect(r.failure).toBe("PERSISTENCE_FAILED")
    expect(r.stage).toBe("STOPPED")
    expect(order).not.toContain("parse")
    expect(r.error?.message).toContain("disco lleno")
  })

  it("persistencia del RESULTADO falla → PERSISTENCE_FAILED conservando validación", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, persistResultImpl: () => { throw new Error("rename falló") } })
    )
    expect(r.failure).toBe("PERSISTENCE_FAILED")
    expect(r.validation).toBeDefined() // la validación no se pierde
    expect(r.rawPath && fs.existsSync(r.rawPath)).toBe(true)
  })

  it("generación falla → GENERATION_FAILED, UN intento y sin ninguna etapa posterior", async () => {
    const dir = tmpDir()
    const order: string[] = []
    let calls = 0
    const r = await runEvaluationPipeline(
      makeDeps({
        dir,
        order,
        generateImpl: () => {
          calls++
          throw new Error("Groq error 503")
        },
      })
    )
    expect(r.failure).toBe("GENERATION_FAILED")
    expect(calls).toBe(1) // SIN reintento de generación
    expect(order).toEqual(["generate"])
    expect(r.uncertainDelivery).toBeFalsy()
  })

  it("estado de entrega incierto → uncertainDelivery (NO reenviar)", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const err = Object.assign(new Error("timeout tras enviar"), { uncertainDelivery: true })
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, generateImpl: () => { throw err } })
    )
    expect(r.finalState).toBe("GENERATION_FAILED")
    expect(r.uncertainDelivery).toBe(true)
    expect(order).toEqual(["generate"]) // nada más se ejecuta
  })

  it("JSON inválido en la respuesta → PARSE_FAILED sin tocar al modelo otra vez", async () => {
    const dir = tmpDir()
    const order: string[] = []
    let generateCalls = 0
    const badRaw: RawHttpResponse = { ...RAW, bodyText: "esto no es JSON {" }
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, generateImpl: async () => { generateCalls++; return badRaw } })
    )
    expect(r.failure).toBe("PARSE_FAILED")
    expect(generateCalls).toBe(1) // ningún reintento
    expect(r.rawPath && fs.existsSync(r.rawPath)).toBe(true) // bruto inválido recuperable
    const stored = JSON.parse(fs.readFileSync(r.rawPath!, "utf8"))
    expect(stored.bodyText).toBe("esto no es JSON {") // el cuerpo malo se conserva tal cual
  })

  it("SCHEMA failure (issues) → SCHEMA_FAILED y STOP: bruto+draft conservados, sin audit/validate", async () => {
    const dir = tmpDir()
    const order: string[] = []
    let generateCalls = 0
    const r = await runEvaluationPipeline(
      makeDeps({
        dir,
        order,
        generateImpl: async () => { generateCalls++; return RAW },
        schemaCheckImpl: () => [{ index: 0, field: "claim", reason: "campo claim ausente" }],
      })
    )
    expect(r.failure).toBe("SCHEMA_FAILED")
    expect(r.stage).toBe("STOPPED")
    expect(r.schemaIssues).toHaveLength(1)
    expect(r.draft).toBeDefined() // draft conservado
    expect(r.rawPath && fs.existsSync(r.rawPath)).toBe(true) // bruto conservado
    expect(order).toContain("schemaCheck")
    expect(order).not.toContain("audit")
    expect(order).not.toContain("validate")
    expect(generateCalls).toBe(1) // sin reintento ni regeneración
    expect(r.error?.message).toContain("Contrato estructural")
  })

  it("SCHEMA failure lanzando excepción → también SCHEMA_FAILED (el pipeline no crashea)", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, schemaCheckImpl: () => { throw new Error("contrato violado: claim ausente") } })
    )
    expect(r.failure).toBe("SCHEMA_FAILED")
    expect(r.stage).toBe("STOPPED")
    expect(r.error?.message).toContain("contrato violado")
    expect(r.draft).toBeDefined()
    expect(order).not.toContain("audit")
  })

  it("schemaCheck vacío (cumple) → continúa en orden: parse → schemaCheck → audit → validate → persistResult", async () => {
    const dir = tmpDir()
    const order: string[] = []
    const r = await runEvaluationPipeline(
      makeDeps({ dir, order, schemaCheckImpl: () => [] })
    )
    expect(order).toEqual(["generate", "persistRaw", "parse", "schemaCheck", "audit", "validate", "persistResult"])
    expect(r.finalState).toBe("NEEDS_REVIEW")
    expect(r.stage).toBe("COMPLETE")
  })
})
