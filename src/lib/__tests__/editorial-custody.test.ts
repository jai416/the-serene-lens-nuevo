import { describe, it, expect, afterEach, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import {
  beginCustodyRun,
  custodyWrite,
  finalizeCustodyRun,
  recordCustodyStage,
  listCustodyRuns,
  findCustodyRunsByBrief,
  verifyCustodyRun,
  getCustodyRun,
  readCustodyArtifact,
  custodyStorageUsage,
  defaultCustodyDir,
  validateCustodyId,
  extractProviderMetadata,
  STORAGE_LIMITS,
  StorageLimitError,
  CUSTODY_ENV_VAR,
  PIPELINE_VERSION,
} from "@/lib/editorial/artifact-custody"
import { runEvaluationPipeline, type RawHttpResponse } from "@/lib/editorial/evaluation-pipeline"

/**
 * M3.5.15 — Tests de custodia persistente (§11:25 casos).
 * Filesystem temporal EXCLUSIVAMENTE para tests; cada test limpia SOLO su
 * propio directorio (mkdtemp). Sin red: el módulo solo usa node:fs/path/crypto.
 */

const dirs: string[] = []
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "custody-test-"))
  dirs.push(d)
  return d
}
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const IDENT = { briefId: "brief-8bd7937e", format: "CAROUSEL", platform: "INSTAGRAM", model: "openai/gpt-oss-120b", packetFingerprint: "42b71fa26dc2491e292afc61798acfee1301a32937ac9e074ecb84c32e190e42" }

const RAW_OK: RawHttpResponse = {
  httpStatus: 200,
  bodyText: JSON.stringify({
    model: "openai/gpt-oss-120b",
    choices: [{ message: { content: '{"format":"CAROUSEL","slides":[]}' }, finish_reason: "stop" }],
    usage: { prompt_tokens: 3094, completion_tokens: 3435, total_tokens: 6529, completion_tokens_details: { reasoning_tokens: 2348 } },
    system_fingerprint: "fp_f73454f048",
    x_groq: { id: "req_01m7ztn9yees2byzrh349ctr6k" },
  }),
  model: "openai/gpt-oss-120b",
  usage: { prompt_tokens: 3094, completion_tokens: 3435, total_tokens: 6529, completion_tokens_details: { reasoning_tokens: 2348 } },
  latencyMs: 8133,
  httpCalls: 1,
}

function newRun(dir?: string) {
  return beginCustodyRun(IDENT, { dir: dir ?? tmpDir() })
}

// ──1-4: persistencia + manifest + hash ────────────────────────────────────

describe("Custodia — escritura y manifest", () => {
  it("1) persistencia raw exitosa: archivo + inventario con hash en el manifest", () => {
    const s = newRun()
    const w = custodyWrite(s, "raw-response", RAW_OK)
    expect(fs.existsSync(w.path)).toBe(true)
    const m = JSON.parse(fs.readFileSync(path.join(s.runDir, "manifest.json"), "utf8"))
    expect(m.artifacts).toHaveLength(1)
    expect(m.artifacts[0].kind).toBe("raw-response")
    expect(m.artifacts[0].sha256).toBe(w.sha256)
    expect(m.artifacts[0].bytes).toBe(w.bytes)
    expect(m.stageTimestamps["raw-response-persisted"]).toBeDefined()
  })

  it("2) persistencia evaluation exitosa + finalize → COMPLETE/VERIFIED", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    custodyWrite(s, "evaluation", { validationStatus: "NEEDS_REVIEW", issues: [] })
    const m = finalizeCustodyRun(s, { finalState: "NEEDS_REVIEW" })
    expect(m.persistenceState).toBe("COMPLETE")
    expect(m.verificationState).toBe("VERIFIED")
    expect(m.finalState).toBe("NEEDS_REVIEW")
    expect(m.artifacts).toHaveLength(2)
  })

  it("3) manifest con la identidad completa de la ejecución", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    const m = finalizeCustodyRun(s)
    expect(m.runId).toBe(s.runId)
    expect(m.briefId).toBe("brief-8bd7937e")
    expect(new Date(m.createdAt).toISOString()).toBe(m.createdAt) // UTC ISO
    expect(m.createdAt.endsWith("Z")).toBe(true)
    expect(m.pipelineVersion).toBe(PIPELINE_VERSION)
    expect(m.format).toBe("CAROUSEL")
    expect(m.platform).toBe("INSTAGRAM")
    expect(m.model).toBe("openai/gpt-oss-120b")
    expect(m.packetFingerprint).toBe(IDENT.packetFingerprint!)
    expect(Array.isArray(m.artifacts)).toBe(true)
    expect(m.artifacts[0]).toMatchObject({ kind: "raw-response" })
    expect(typeof m.artifacts[0].sha256).toBe("string")
    expect(typeof m.artifacts[0].bytes).toBe("number")
  })

  it("4) SHA-256 correcto: el hash del fichero coincide con el manifest", () => {
    const s = newRun()
    const w = custodyWrite(s, "raw-response", RAW_OK)
    const content = fs.readFileSync(w.path, "utf8")
    const recomputed = crypto.createHash("sha256").update(content, "utf8").digest("hex")
    expect(recomputed).toBe(w.sha256)
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.artifacts[0].hashOk).toBe(true)
  })
})

// ──5-7: recuperación e integridad ─────────────────────────────────────────

describe("Custodia — recuperación offline", () => {
  it("5) recuperación por runId → run completo con manifest verificado", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    custodyWrite(s, "evaluation", { validationStatus: "NEEDS_REVIEW" })
    finalizeCustodyRun(s)
    const got = getCustodyRun(s.runId, s.baseDir)
    expect(got.state).toBe("COMPLETE")
    expect(got.manifest?.briefId).toBe(IDENT.briefId)
    expect(got.runDir).toBe(s.runDir)
  })

  it("6) recuperación por briefId → lista los runs del brief", () => {
    const dir = tmpDir()
    const a = beginCustodyRun(IDENT, { dir })
    const b = beginCustodyRun({ ...IDENT, briefId: "brief-otro" }, { dir })
    custodyWrite(a, "raw-response", RAW_OK)
    custodyWrite(b, "raw-response", RAW_OK)
    const found = findCustodyRunsByBrief("brief-8bd7937e", dir)
    expect(found).toHaveLength(1)
    expect(found[0].runId).toBe(a.runId)
    expect(listCustodyRuns(dir)).toHaveLength(2)
  })

  it("7) verificación de integridad exitosa → COMPLETE sin issues", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    custodyWrite(s, "evaluation", { ok: true })
    finalizeCustodyRun(s)
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.state).toBe("COMPLETE")
    expect(v.issues).toHaveLength(0)
    expect(v.artifacts.every((a) => a.present && a.hashOk && a.parseOk)).toBe(true)
  })
})

// ──8-13: fallos de integridad ─────────────────────────────────────────────

describe("Custodia — detección de fallos", () => {
  it("8) hash incorrecto (fichero alterado) → CORRUPTED", () => {
    const s = newRun()
    const w = custodyWrite(s, "raw-response", RAW_OK)
    fs.writeFileSync(w.path, JSON.stringify(RAW_OK, null, 1) + " ") // alterado
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.state).toBe("CORRUPTED")
    expect(v.issues.join(" ")).toContain("NO coincide")
  })

  it("9) raw missing → PARTIAL con artefacto ausente reportado", () => {
    const s = newRun()
    const w = custodyWrite(s, "raw-response", RAW_OK)
    fs.unlinkSync(w.path)
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.state).toBe("PARTIAL")
    expect(v.issues.join(" ")).toContain("artefacto ausente: raw-response")
    expect(v.artifacts[0].present).toBe(false)
  })

  it("10) evaluation missing → persistencia PARTIAL al finalizar con required", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    const m = finalizeCustodyRun(s, { required: ["raw-response", "evaluation"] })
    expect(m.persistenceState).toBe("PARTIAL")
    expect(m.errors.join(" ")).toContain("evaluation")
    expect(verifyCustodyRun(s.runId, s.baseDir).state).toBe("PARTIAL")
  })

  it("11) manifest incompleto → PARTIAL con campo faltante reportado", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    const mPath = path.join(s.runDir, "manifest.json")
    const m = JSON.parse(fs.readFileSync(mPath, "utf8"))
    delete m.briefId
    fs.writeFileSync(mPath, JSON.stringify(m))
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.state).toBe("PARTIAL")
    expect(v.issues.join(" ")).toContain('manifest incompleto: falta "briefId"')
  })

  it("12) archivo corrupto (JSON ilegible) → CORRUPTED", () => {
    const s = newRun()
    const w = custodyWrite(s, "raw-response", RAW_OK)
    fs.writeFileSync(w.path, "{esto no es json")
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.state).toBe("CORRUPTED")
    expect(v.issues.join(" ")).toContain("JSON corrupto")
  })

  it("13) escritura interrumpida (tmp huérfano) → detectada como PARTIAL", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    fs.writeFileSync(path.join(s.runDir, "raw-response.json.tmp-deadbeef"), '{"parcial"')
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.state).toBe("PARTIAL")
    expect(v.issues.join(" ")).toContain("temporal huérfano")
  })

  it("runId sin manifest (run inexistente) → MISSING", () => {
    const dir = tmpDir()
    const v = verifyCustodyRun("no-existe-123", dir)
    expect(v.state).toBe("MISSING")
    expect(v.manifest).toBeNull()
  })
})

// ──14,21-23: límites, sobrescritura e integración con la pipeline ────────

describe("Custodia — límites, no sobrescritura e integración pipeline", () => {
  it("14) storage limit → StorageLimitError + persistencia FAILED + nada borrado", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", { small: true })
    expect(() => custodyWrite(s, "evaluation", { big: "x".repeat(5000) }, { limits: { maxArtifactBytes: 100 } })).toThrow(StorageLimitError)
    const m = JSON.parse(fs.readFileSync(path.join(s.runDir, "manifest.json"), "utf8"))
    expect(m.persistenceState).toBe("FAILED")
    expect(m.errors.join(" ")).toContain("storage limit")
    // no se borró ni sobrescribió el artefacto previo
    expect(fs.existsSync(path.join(s.runDir, "raw-response.json"))).toBe(true)
    expect(m.artifacts).toHaveLength(1)
  })

  it("14b) límite total de almacenamiento → StorageLimitError + FAILED", () => {
    const s = newRun()
    expect(() => custodyWrite(s, "raw-response", { data: "x".repeat(3000) }, { limits: { maxTotalBytes: 1000 } })).toThrow(StorageLimitError)
    expect(JSON.parse(fs.readFileSync(path.join(s.runDir, "manifest.json"), "utf8")).persistenceState).toBe("FAILED")
  })

  it("21) no se sobrescriben runs ni kinds existentes", () => {
    const dir = tmpDir()
    const a = beginCustodyRun(IDENT, { dir })
    const b = beginCustodyRun(IDENT, { dir }) // mismo briefId → runId distinto
    expect(a.runId).not.toBe(b.runId)
    custodyWrite(a, "raw-response", RAW_OK)
    expect(() => custodyWrite(a, "raw-response", { otro: true })).toThrow(/no se sobrescribe/)
    expect(findCustodyRunsByBrief(IDENT.briefId, dir)).toHaveLength(2)
    expect(() => beginCustodyRun(IDENT, { dir, runId: a.runId })).toThrow(/ya existe/)
  })

  it("22) error de persistencia del raw → PERSISTENCE_FAILED sin generación adicional", async () => {
    const dir = tmpDir()
    const s = beginCustodyRun(IDENT, { dir })
    let generateCalls = 0
    const r = await runEvaluationPipeline({
      generate: async () => { generateCalls++; return RAW_OK },
      persistRaw: (raw) => custodyWrite(s, "raw-response", raw, { limits: { maxArtifactBytes: 10 } }), // falla
      parse: () => ({ slides: [] }),
      audit: () => ({}),
      validate: () => ({ status: "NEEDS_REVIEW" }),
      persistResult: () => custodyWrite(s, "evaluation", {}),
    })
    expect(r.failure).toBe("PERSISTENCE_FAILED")
    expect(generateCalls).toBe(1) // sin reintento ni segunda generación
    expect(JSON.parse(fs.readFileSync(path.join(s.runDir, "manifest.json"), "utf8")).persistenceState).toBe("FAILED")
  })

  it("23) fallo en la evaluación → el raw permanece custodiado y recuperable", async () => {
    const dir = tmpDir()
    const s = beginCustodyRun(IDENT, { dir })
    const r = await runEvaluationPipeline({
      generate: async () => RAW_OK,
      persistRaw: (raw) => custodyWrite(s, "raw-response", raw),
      parse: (raw) => JSON.parse(JSON.parse(raw.bodyText).choices[0].message.content),
      audit: () => { throw new Error("audit falló") },
      validate: () => ({ status: "NEEDS_REVIEW" }),
      persistResult: () => custodyWrite(s, "evaluation", {}),
    })
    expect(r.failure).toBe("AUDIT_FAILED")
    finalizeCustodyRun(s, { required: ["raw-response"] })
    const v = verifyCustodyRun(s.runId, s.baseDir)
    expect(v.state).toBe("COMPLETE") // raw custodiado pese al fallo de la evaluación
    const recovered = readCustodyArtifact(s.runId, "raw-response", s.baseDir) as typeof RAW_OK
    expect(recovered.httpStatus).toBe(200)
    expect((recovered as any).bodyText).toContain("CAROUSEL")
  })
})

// ──15-16: identificadores y traversal ─────────────────────────────────────

describe("Custodia — seguridad de identificadores y rutas", () => {
  it("15) identificadores inválidos → rechazados", () => {
    for (const bad of ["", "con espacios", "con/slash", "con\\backslash", "punto..punto", "a".repeat(200)]) {
      expect(() => validateCustodyId("runId", bad), bad).toThrow(/inválido/)
    }
    expect(() => beginCustodyRun({ ...IDENT, briefId: "mal id" }, { dir: tmpDir() })).toThrow(/inválido/)
    expect(() => custodyWrite(newRun(), "BAD KIND", {})).toThrow(/inválido/)
  })

  it("16) path traversal → rechazado en runId, briefId y kind", () => {
    const dir = tmpDir()
    for (const bad of ["../../etc", "..", "../..", "a/../../b"]) {
      expect(() => beginCustodyRun(IDENT, { dir, runId: bad }), bad).toThrow(/inválido/)
      expect(() => verifyCustodyRun(bad, dir), bad).toThrow(/inválido/)
    }
    const s = newRun(dir)
    expect(() => custodyWrite(s, "../../escape", {})).toThrow(/inválido/)
    expect(() => readCustodyRunSafe(s.runId, "../../manifest", dir)).toThrow(/inválido/)
  })
  function readCustodyRunSafe(runId: string, kind: string, dir: string) {
    return readCustodyArtifact(runId, kind, dir)
  }
})

// ──17-18: metadata del proveedor (nunca inventada) ────────────────────────

describe("Custodia — metadata real del proveedor", () => {
  it("17) metadata presente en la respuesta real → registrada en el manifest", () => {
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    const m = JSON.parse(fs.readFileSync(path.join(s.runDir, "manifest.json"), "utf8"))
    expect(m.providerMetadata).toMatchObject({
      httpStatus: 200,
      latencyMs: 8133,
      model: "openai/gpt-oss-120b",
      finishReason: "stop",
      promptTokens: 3094,
      completionTokens: 3435,
      totalTokens: 6529,
      reasoningTokens: 2348,
      systemFingerprint: "fp_f73454f048",
      requestId: "req_01m7ztn9yees2byzrh349ctr6k",
    })
  })

  it("18) metadata ausente → null; NUNCA se inventa ni estima", () => {
    const partial = extractProviderMetadata({ bodyText: "no-json", latencyMs: 100 })
    expect(partial).toEqual({
      httpStatus: null, latencyMs: 100, provider: null, model: null, finishReason: null,
      promptTokens: null, completionTokens: null, totalTokens: null, reasoningTokens: null,
      systemFingerprint: null, requestId: null,
    })
    const empty = extractProviderMetadata(undefined)
    expect(Object.values(empty).every((v) => v === null)).toBe(true)
    // claves exactas: sin campos inventados
    expect(Object.keys(empty).sort()).toEqual(
      ["completionTokens", "finishReason", "httpStatus", "latencyMs", "model", "promptTokens", "provider", "reasoningTokens", "requestId", "systemFingerprint", "totalTokens"].sort()
    )
  })
})

// ──19-20: recuperación sin proveedor ──────────────────────────────────────

describe("Custodia — recuperación100% offline", () => {
  it("19-20) listar/verificar/leer sin NINGUNA llamada externa (fetch jamás invocado)", () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal("fetch", fetchSpy)
    const s = newRun()
    custodyWrite(s, "raw-response", RAW_OK)
    custodyWrite(s, "evaluation", { status: "NEEDS_REVIEW" })
    finalizeCustodyRun(s)
    expect(listCustodyRuns(s.baseDir)).toHaveLength(1)
    expect(verifyCustodyRun(s.runId, s.baseDir).state).toBe("COMPLETE")
    expect(readCustodyArtifact(s.runId, "raw-response", s.baseDir)).toMatchObject({ httpStatus: 200 })
    expect(getCustodyRun(s.runId, s.baseDir).state).toBe("COMPLETE")
    expect(custodyStorageUsage(s.baseDir).totalBytes).toBeGreaterThan(0)
    expect(fetchSpy).not.toHaveBeenCalled() // cero llamadas al proveedor
  })
})

// ──24-25: ubicación del almacenamiento ────────────────────────────────────

describe("Custodia — ubicación por defecto segura", () => {
  it("24) el default NO está en public/ y un env hacia public/ se rechaza", () => {
    const def = defaultCustodyDir()
    expect(def.split(path.sep)).not.toContain("public")
    expect(def.endsWith(path.join("data", "editorial-artifacts"))).toBe(true)
    vi.stubEnv(CUSTODY_ENV_VAR, "/home/jai/theserene/public/artifacts")
    expect(() => defaultCustodyDir()).toThrow(/public/)
    vi.stubEnv(CUSTODY_ENV_VAR, path.join("/home/jai/theserene/src/app", "public", "x"))
    expect(() => defaultCustodyDir()).toThrow(/public/)
  })

  it("25) el default NO está en /tmp y un env hacia /tmp se rechaza", () => {
    const def = defaultCustodyDir()
    expect(def.startsWith(os.tmpdir())).toBe(false)
    vi.stubEnv(CUSTODY_ENV_VAR, "/tmp/opencode-custody")
    expect(() => defaultCustodyDir()).toThrow(/temporal/)
  })
})
