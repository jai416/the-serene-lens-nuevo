import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import { executeEditorialRun, type EditorialRunOutcome } from "@/lib/editorial/editorial-run"
import {
  readCustodyArtifact,
  openCustodyRun,
  custodyWrite,
  verifyCustodyRun,
  PIPELINE_VERSION,
} from "@/lib/editorial/artifact-custody"
import type { RawHttpResponse } from "@/lib/editorial/evaluation-pipeline"
import { buildContentBrief, type BriefInput, type BriefSource } from "@/lib/editorial/brief"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"

/**
 * M3.5.16 — Prueba end-to-end OFFLINE del flujo canónico con custodia.
 * Fixtures locales: NINGÚN contenido de proveedor, NINGUNA llamada externa.
 * Inyección de fallos exclusivamente en fixtures temporales de test.
 */

const dirs: string[] = []
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "editorial-run-e2e-"))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      fs.chmodSync(d, 0o700)
      for (const e of fs.readdirSync(d)) {
        try { fs.chmodSync(path.join(d, e), 0o700) } catch { /* archivo normal */ }
      }
    } catch { /* mejor esfuerzo */ }
    fs.rmSync(d, { recursive: true, force: true })
  }
})

// ── Fixtures locales ──────────────────────────────────────────────────────

const SRC: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/70000001/",
  title: "A Randomized Controlled Trial of SPF50 photoprotection",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "In this randomized controlled trial,40 patients with dermatitis used SPF50 photoprotection for4 weeks and UV exposure was monitored.",
  publishedAt: new Date("2026-06-01"),
}

function makeBriefInput(sources: BriefSource[]): BriefInput {
  const gap: GapEvaluation = {
    status: "ANGLE_GAP", topicCoverage: "COVERED", reasons: ["x"],
    evidence: { publicItems: [], unpublishedItems: [], guideItems: [], knowledgeItems: [], keywordItems: [] },
    demandSignal: null, saturation: 1, query: { topic: "protector solar" },
  }
  const context: EditorialContext = {
    platform: "INSTAGRAM", format: "CAROUSEL", audience: "BEGINNER",
    saasAngle: "ANALYZER", freshness: { kind: "EVERGREEN" }, now: new Date("2026-06-01T00:00:00Z"),
  }
  const trend: TrendSignals = { evidence: 65, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "RCT" }
  return { gap, context, score: scoreEditorialOpportunity(gap, context, trend), trend, sources, now: new Date("2026-06-01T00:00:00Z") }
}
const brief = () => buildContentBrief(makeBriefInput([SRC]))

/** Draft contract-válido que produce NEEDS_REVIEW (100% sin fuente, contexto NEGATIVA). */
const NEEDS_REVIEW_DRAFT = {
  format: "CAROUSEL",
  slides: [
    { number: 1, title: "Protección diaria", text: "La protección UV es el primer paso de una rutina de cuidado de la piel.", objective: "x", visualIdea: "y" },
    { number: 2, title: "Lo que dice la ciencia", text: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.", objective: "x", visualIdea: "y", scientificRef: SRC.url },
    { number: 3, title: "Resumen", text: "Ningún filtro bloquea el100% de los rayos UV: la protección es diaria y constante.", objective: "x", visualIdea: "y" },
  ],
  cta: null,
  claimLinks: [
    {
      claim: "Los protectores solares no bloquean toda la radiación UV según los estudios revisados.",
      evidenceIds: ["ev-70000001-0"],
      claimType: "SCIENTIFIC",
      slideNumber: 2,
      scope: "Ensayo controlado aleatorio en40 pacientes con dermatitis",
      sourceUrl: SRC.url,
    },
  ],
}

function rawFixture(): RawHttpResponse {
  return {
    httpStatus: 200,
    bodyText: JSON.stringify({
      model: "openai/gpt-oss-120b",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(NEEDS_REVIEW_DRAFT) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 2500, completion_tokens: 1500, total_tokens: 4000, completion_tokens_details: { reasoning_tokens: 600 } },
      system_fingerprint: "fp_test_e2e",
      x_groq: { id: "req_test_e2e_001" },
    }),
    model: "openai/gpt-oss-120b",
    usage: { prompt_tokens: 2500, completion_tokens: 1500, total_tokens: 4000, completion_tokens_details: { reasoning_tokens: 600 } },
    latencyMs: 1234,
    httpCalls: 1,
  }
}

function makeParams(dir: string, generate: () => Promise<RawHttpResponse>, hooks?: Parameters<typeof executeEditorialRun>[0]["hooks"]) {
  return { brief: brief(), sources: [SRC], model: "openai/gpt-oss-120b", custody: { dir }, generate, hooks }
}

async function happyRun(dir?: string): Promise<{ out: EditorialRunOutcome; calls: number; dir: string }> {
  const d = dir ?? tmpDir()
  let calls = 0
  const out = await executeEditorialRun(makeParams(d, async () => { calls++; return rawFixture() }))
  return { out, calls, dir: d }
}

// ── §5 — End-to-end offline (13 puntos) ───────────────────────────────────

describe("E2E offline — flujo canónico con custodia", () => {
  it("recorre los13 puntos y conserva NEEDS_REVIEW sin alterarlo", async () => {
    const { out, calls, dir } = await happyRun()
    const { session, manifest, verification, pipeline } = out

    //1) runId único
    expect(session.runId).toMatch(/-\w{6}$/)
    expect(session.runDir.startsWith(dir)).toBe(true)
    //2) manifest inicial/identidad
    expect(manifest).not.toBeNull()
    expect(manifest!.briefId).toBe(brief().id)
    expect(manifest!.briefId).toBe("brief-" + brief().id.split("-")[1]) // consistente
    expect(manifest!.createdAt.endsWith("Z")).toBe(true)
    expect(manifest!.model).toBe("openai/gpt-oss-120b")
    expect(manifest!.format).toBe("CAROUSEL")
    expect(manifest!.platform).toBe("INSTAGRAM")
    expect(manifest!.packetFingerprint).toBe(out.packetFingerprint)
    expect(manifest!.stageTimestamps["input-persisted"]).toBeDefined()
    //3) raw persistido +4) recuperable
    expect(manifest!.artifacts.some((a) => a.kind === "raw-response")).toBe(true)
    const raw = readCustodyArtifact(session.runId, "raw-response", dir) as any
    expect(raw.httpStatus).toBe(200)
    expect(raw.bodyText).toContain("CAROUSEL")
    //5-8) pipeline completo con etapas trazadas
    expect(pipeline.stage).toBe("COMPLETE")
    for (const st of ["generated", "raw-persisted", "parsed", "schema-checked", "audited", "validated", "evaluation-persisted"]) {
      expect(manifest!.stageTimestamps[st], st).toBeDefined()
    }
    //9) evaluation persistida +10) recuperable con NEEDS_REVIEW CONSERVADO
    const evaluation = readCustodyArtifact(session.runId, "evaluation", dir) as any
    expect(evaluation.validationStatus).toBe("NEEDS_REVIEW")
    expect(evaluation.validationStatus).toBe(pipeline.finalState)
    expect(evaluation.validationIssues.some((i: any) => i.code === "UNSOURCED_PERCENTAGE" && i.context === "NEGATIVA")).toBe(true)
    expect(evaluation.claimStatuses.length).toBeGreaterThan(0)
    expect(evaluation.auditIssues).toBeDefined()
    expect(evaluation.validatorsVersion).toBe(PIPELINE_VERSION)
    // artefacto "input": prompt/packet exactos custodiados
    const input = readCustodyArtifact(session.runId, "input", dir) as any
    expect(input.packetFingerprint).toBe(out.packetFingerprint)
    expect(typeof input.system).toBe("string")
    expect(typeof input.packet).toBe("string")
    expect(input.preflight.state).toBe(out.preflightState)
    //11) SHA-256 correcto
    const evalEntry = manifest!.artifacts.find((a) => a.kind === "evaluation")!
    const evalSha = crypto.createHash("sha256").update(fs.readFileSync(path.join(session.runDir, "evaluation.json"), "utf8"), "utf8").digest("hex")
    expect(evalSha).toBe(evalEntry.sha256)
    //12) verificación completa
    expect(verification?.state).toBe("COMPLETE")
    expect(verification?.issues).toHaveLength(0)
    expect(manifest!.verificationState).toBe("VERIFIED")
    //13) estado consistente
    expect(manifest!.persistenceState).toBe("COMPLETE")
    expect(manifest!.finalState).toBe("NEEDS_REVIEW")
    expect(out.finalizeError).toBeNull()
    expect(calls).toBe(1) // una sola "generación" (fixture), sin retries
    // seguridad: ningún artefacto contiene secretos
    const allContent = fs.readdirSync(session.runDir).map((f) => fs.readFileSync(path.join(session.runDir, f), "utf8")).join("\n")
    expect(allContent).not.toContain("Authorization")
    expect(allContent).not.toContain("Bearer ")
    expect(allContent).not.toContain("GROQ_API_KEY")
  })

  it("§4: reevaluación offline DIFERENCIADA en el mismo run, sin tocar la evaluación original", async () => {
    const { out, dir } = await happyRun()
    const originalBytes = fs.readFileSync(path.join(out.session.runDir, "evaluation.json"), "utf8")
    const reSession = openCustodyRun(out.session.runId, dir)
    custodyWrite(reSession, "evaluation-reeval", {
      evaluatedAt: new Date().toISOString(),
      validatorsVersion: PIPELINE_VERSION,
      validationStatus: "NEEDS_REVIEW",
      note: "reevaluación offline con validators posteriores (fixture)",
    })
    // la evaluación ORIGINAL queda byte-idéntica (nunca se sobrescribe)
    expect(fs.readFileSync(path.join(out.session.runDir, "evaluation.json"), "utf8")).toBe(originalBytes)
    const manifest = JSON.parse(fs.readFileSync(path.join(out.session.runDir, "manifest.json"), "utf8"))
    expect(manifest.artifacts.map((a: any) => a.kind).sort()).toEqual(["evaluation", "evaluation-reeval", "input", "raw-response"])
    const v = verifyCustodyRun(out.session.runId, dir)
    expect(v.state).toBe("COMPLETE") // ambas evaluaciones verificadas por hash
    const reeval = readCustodyArtifact(out.session.runId, "evaluation-reeval", dir) as any
    expect(reeval.validatorsVersion).toBe(PIPELINE_VERSION)
    // trazabilidad original↔reevaluación
    const original = readCustodyArtifact(out.session.runId, "evaluation", dir) as any
    expect(original.runId).toBe(out.session.runId)
    expect(reeval.note).toContain("reevaluación")
  })
})

// ── §6 — Inyección de fallos ──────────────────────────────────────────────

describe("§6 — Inyección de fallos (fixtures aislados)", () => {
  it("A: raw write failure → PERSISTENCE_FAILED, un solo intento, ningún falso COMPLETE", async () => {
    const dir = tmpDir()
    let calls = 0
    const out = await executeEditorialRun(
      makeParams(dir, async () => { calls++; return rawFixture() }, {
        beforePersistRaw: () => { throw new Error("fallo simulado de escritura del raw") },
      })
    )
    expect(out.pipeline.failure).toBe("PERSISTENCE_FAILED")
    expect(calls).toBe(1) //0 reintentos,0 llamadas adicionales al proveedor
    expect(out.manifest!.finalState).toBe("PERSISTENCE_FAILED")
    expect(out.manifest!.persistenceState).toBe("PARTIAL") // raw ausente: jamás COMPLETE
    expect(out.manifest!.verificationState).not.toBe("VERIFIED")
    expect(out.verification?.state).not.toBe("COMPLETE")
    expect(out.manifest!.artifacts.some((a) => a.kind === "raw-response")).toBe(false)
    expect(out.manifest!.artifacts.some((a) => a.kind === "input")).toBe(true)
    expect(out.manifest!.errors.join(" ")).toContain("raw-response")
  })

  it("B: evaluation write failure → raw recuperable, run PARCIAL identificable, sin custodia completa", async () => {
    const dir = tmpDir()
    let calls = 0
    const out = await executeEditorialRun(
      makeParams(dir, async () => { calls++; return rawFixture() }, {
        beforePersistResult: () => { throw new Error("fallo simulado de escritura de la evaluación") },
      })
    )
    expect(out.pipeline.failure).toBe("PERSISTENCE_FAILED")
    expect(out.pipeline.error?.stage).toBe("VALIDATED")
    expect(calls).toBe(1)
    // raw recuperable pese al fallo
    const raw = readCustodyArtifact(out.session.runId, "raw-response", dir) as any
    expect(raw.httpStatus).toBe(200)
    // evaluación incompleta declarada, jamás custodia completa
    expect(out.manifest!.persistenceState).toBe("PARTIAL")
    expect(out.manifest!.errors.join(" ")).toContain("evaluation")
    expect(out.manifest!.verificationState).not.toBe("VERIFIED")
    expect(() => readCustodyArtifact(out.session.runId, "evaluation", dir)).toThrow()
    // run identificable y recuperable para reevaluación offline posterior
    const recovered = verifyCustodyRun(out.session.runId, dir)
    expect(recovered.manifest?.briefId).toBe(brief().id)
    expect(recovered.state).toBe("PARTIAL")
  })

  it("C: manifest write failure → error explícito (finalizeError), nunca custodia verificable", async () => {
    const dir = tmpDir()
    let out: EditorialRunOutcome | undefined
    try {
      out = await executeEditorialRun(
        makeParams(dir, async () => rawFixture(), {
          // deja el runDir de solo-lectura: la escritura del manifest/ artefacto falla
          beforePersistRaw: (session) => { fs.chmodSync(session.runDir, 0o555) },
        })
      )
    } finally {
      if (out) fs.chmodSync(out.session.runDir, 0o700) // restaurar para limpieza
      else for (const e of fs.readdirSync(dir)) { try { fs.chmodSync(path.join(dir, e), 0o700) } catch { /* */ } }
    }
    expect(out).toBeDefined()
    expect(out!.pipeline.failure).toBe("PERSISTENCE_FAILED") // el fallo se propaga, no se oculta
    expect(out!.finalizeError) // manifest no pudo finalizarse → error EXPLÍCITO
    expect(typeof out!.finalizeError).toBe("string")
    expect(out!.manifest === null || out!.manifest.persistenceState !== "COMPLETE").toBe(true)
    expect(out!.verification?.state).not.toBe("COMPLETE") // jamás afirma recuperación verificable
    const v = verifyCustodyRun(out!.session.runId, dir)
    expect(v.state).not.toBe("COMPLETE")
  })

  it("D: integridad alterada (solo fixture local) → CORRUPTED con hash mismatch, nunca COMPLETE", async () => {
    const { out, dir } = await happyRun()
    const evalPath = path.join(out.session.runDir, "evaluation.json")
    fs.writeFileSync(evalPath, fs.readFileSync(evalPath, "utf8") + " ") // alteración local
    const v = verifyCustodyRun(out.session.runId, dir)
    expect(v.state).toBe("CORRUPTED")
    expect(v.issues.join(" ")).toContain("NO coincide")
    expect(() => readCustodyArtifact(out.session.runId, "evaluation", dir)).toThrow(/corrupto/)
    // el manifest sigue certificando el hash ORIGINAL (la alteración queda detectada)
    const manifest = JSON.parse(fs.readFileSync(path.join(out.session.runDir, "manifest.json"), "utf8"))
    expect(manifest.verificationState).toBe("VERIFIED") // histórico: verificado en su momento
    expect(v.state).not.toBe("COMPLETE") // la verificación ACTUAL lo detecta
  })
})
