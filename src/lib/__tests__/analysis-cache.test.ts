import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * M3.5.21-N3-FIX — Tests dedicados de Cache Integrity v4.
 * Unitarios puros (key/historial/validación) + interacciones con la BD
 * MOCKEADA (TTL/purga). Sin IA, sin producción, sin llamadas reales.
 */

const m = vi.hoisted(() => ({
  cache: { findUnique: vi.fn(), deleteMany: vi.fn(), upsert: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db: { cache: m.cache } }))
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import {
  buildAnalysisCacheKey,
  photosFingerprint,
  buildHistoryFingerprint,
  validateCachedValue,
  getCachedAnalysis,
  setCachedAnalysis,
  CACHE_VERSIONS,
  type CacheKeyInput,
  type HistoryRow,
} from "@/lib/analysis-cache"

// ── Fixtures ─────────────────────────────────────────────────────────────
const D1 = new Date("2026-11-01T10:00:00.000Z")
const D2 = new Date("2026-11-10T10:00:00.000Z")

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  createdAt: D1,
  skinType: "Mixta",
  concerns: "acne",
  observations: JSON.stringify([{ zona: "Frente", detalle: "poros visibles", severidad: "Leve" }]),
  ...over,
})

const base: CacheKeyInput = {
  flow: "main",
  photosBase64: ["Zm90by1mcm9udA==", "Zm90by1sZWZ0"],
  userId: "user-1",
  clientId: "client-1",
  age: "25-30",
  concerns: "acne",
  climate: "tropical",
  routine: "completa",
  historyRows: [row()],
}

const VALID_RESULT = {
  skinType: "Mixta",
  observations: [{ zona: "Frente", detalle: "poros visibles", severidad: "Leve" }],
  recommendations: ["Usar protector solar SPF50+"],
  routine: { morning: ["Lavar", "Hidratar"], evening: ["Sérum"] },
  resumenGeneral: "Tu piel se ve equilibrada.",
  confidence: "Alta",
}

const key = (over: Partial<CacheKeyInput> = {}): string | null =>
  buildAnalysisCacheKey({ ...base, ...over })

beforeEach(() => {
  vi.resetAllMocks()
  m.cache.findUnique.mockResolvedValue(null)
  m.cache.deleteMany.mockResolvedValue({ count: 1 })
  m.cache.upsert.mockResolvedValue({})
})

// ── Determinismo (1-6) ───────────────────────────────────────────────────

describe("key v4 — determinismo", () => {
  it("1 — misma entrada → misma key (y namespace v4)", () => {
    const a = key()
    const b = key()
    expect(a).toBe(b)
    expect(a).toMatch(/^skin_cache:v4:[0-9a-f]{64}$/)
  })

  it("2 — orden de fotos distinto → key distinta", () => {
    expect(key({ photosBase64: ["Zm90by1sZWZ0", "Zm90by1mcm9udA=="] })).not.toBe(key())
  })

  it("3 — foto adicional → key distinta (cantidad representada)", () => {
    expect(key({ photosBase64: [...base.photosBase64, "dGVyY2VyYQ=="] })).not.toBe(key())
  })

  it("4 — foto distinta → key distinta", () => {
    expect(key({ photosBase64: ["Zm90by1mcm9udA==", "Zm90by1yaWdodA=="] })).not.toBe(key())
  })

  it("5 — primeros 200+ bytes idénticos y resto distinto → keys distintas", () => {
    const prefijo = "A".repeat(300) // comparte el prefijo que usaba la v3 (200 chars)
    expect(key({ photosBase64: [prefijo + "XXX"] })).not.toBe(key({ photosBase64: [prefijo + "YYY"] }))
    // y el fingerprint individual también difiere
    expect(photosFingerprint([prefijo + "XXX"])).not.toBe(photosFingerprint([prefijo + "YYY"]))
  })

  it("6 — array vacío o foto vacía → SIN key reutilizable (null)", () => {
    expect(buildAnalysisCacheKey({ ...base, photosBase64: [] })).toBeNull()
    expect(buildAnalysisCacheKey({ ...base, photosBase64: [""] })).toBeNull()
    expect(photosFingerprint([])).toBeNull()
    expect(photosFingerprint([""])).toBeNull()
  })
})

// ── Aislamiento (7-9) ────────────────────────────────────────────────────

describe("key v4 — aislamiento", () => {
  it("7 — usuario diferente → key distinta (sin PII: el userId va hasheado)", () => {
    expect(key({ userId: "user-2" })).not.toBe(key())
    expect(key()).not.toContain("user-1") // jamás texto plano
    expect(key({ clientId: "client-1" })).not.toContain("client-1")
  })

  it("8 — clientId diferente → key distinta (y null distinto de presente)", () => {
    expect(key({ clientId: "client-2" })).not.toBe(key())
    expect(key({ clientId: null })).not.toBe(key())
  })

  it("9 — Main vs Stream → key distinta", () => {
    expect(key({ flow: "stream" })).not.toBe(key())
  })
})

// ── Contexto Main (10-17) ────────────────────────────────────────────────

describe("key v4 — contexto de Main", () => {
  it("10-13 — age, concerns, climate o routine distintos → key distinta", () => {
    expect(key({ age: "31-40" })).not.toBe(key())
    expect(key({ concerns: "arrugas" })).not.toBe(key())
    expect(key({ climate: "frio" })).not.toBe(key())
    expect(key({ routine: "minima" })).not.toBe(key())
  })

  it("14 — historial distinto (nueva fila) → key distinta", () => {
    expect(key({ historyRows: [row(), row({ createdAt: D2, skinType: "Seca" })] })).not.toBe(key())
  })

  it("15 — historial vacío → determinista (mismo "-", keys iguales)", () => {
    expect(buildHistoryFingerprint([])).toBe("-")
    expect(buildHistoryFingerprint(undefined)).toBe("-")
    expect(buildHistoryFingerprint(null)).toBe("-")
    expect(key({ historyRows: [] })).toBe(key({ historyRows: undefined }))
  })

  it("16 — misma fecha pero observaciones distintas → key distinta", () => {
    const a = key({ historyRows: [row({ observations: JSON.stringify([{ zona: "Nariz", detalle: "negros" }]) })] })
    const b = key({ historyRows: [row({ observations: JSON.stringify([{ zona: "Frente", detalle: "ok" }]) })] })
    expect(a).not.toBe(b)
  })

  it("17 — misma fecha pero skinType distinto → key distinta", () => {
    expect(key({ historyRows: [row({ skinType: "Seca" })] })).not.toBe(key({ historyRows: [row({ skinType: "Mixta" })] }))
  })

  // ── N3V3-FIX: el orden del historial ES contexto (prompt sensible a
  //    posición: [0] → previousContext y slice(0,5) → historyLines) ──

  it("T1 — mismo conjunto de historial en distinto orden → keys DIFERENTES", () => {
    const r1 = row()
    const r2 = row({ createdAt: D2, skinType: "Seca" })
    expect(key({ historyRows: [r1, r2] })).not.toBe(key({ historyRows: [r2, r1] }))
    expect(buildHistoryFingerprint([r1, r2])).not.toBe(buildHistoryFingerprint([r2, r1]))
  })

  it("T2 — timestamps EMPATADOS intercambiados de posición → keys distintas", () => {
    const a = row({ createdAt: D1, skinType: "Mixta", concerns: "acne" })
    const b = row({ createdAt: D1, skinType: "Seca", concerns: "arrugas" }) // mismo createdAt
    expect(key({ historyRows: [a, b] })).not.toBe(key({ historyRows: [b, a] }))
  })

  it("T3 — frontera de slice(0,5): cambiar el orden que altera el contexto consumido → sin HIT incorrecto", () => {
    const rows = [1, 2, 3, 4, 5, 6].map((n) =>
      row({ createdAt: new Date(Date.UTC(2026, 10, n)), skinType: `Tipo${n}` })
    )
    const swappedBoundary = [...rows.slice(0, 4), rows[5], rows[4]] // posiciones 5↔6 (entra/sale del top-5)
    const swappedTop = [rows[1], rows[0], ...rows.slice(2)] // posiciones 1↔2 (cambia pastAnalyses[0])
    expect(key({ historyRows: rows })).not.toBe(key({ historyRows: swappedBoundary }))
    expect(key({ historyRows: rows })).not.toBe(key({ historyRows: swappedTop }))
  })

  it("T4 — determinismo: mismo historial, mismo orden, mismos datos → MISMA key", () => {
    const rows = [row(), row({ createdAt: D2, skinType: "Seca" })]
    expect(key({ historyRows: rows })).toBe(key({ historyRows: rows.map((r) => ({ ...r })) }))
    expect(buildHistoryFingerprint(rows)).toBe(buildHistoryFingerprint(rows))
  })

  it("T5 — contenido de un campo cubierto (concerns) cambiado → key distinta", () => {
    expect(key({ historyRows: [row({ concerns: "arrugas" })] })).not.toBe(key({ historyRows: [row({ concerns: "acne" })] }))
    expect(key({ historyRows: [row({ concerns: null })] })).not.toBe(key({ historyRows: [row({ concerns: "acne" })] }))
  })
})

// ── Versiones (18-20) ────────────────────────────────────────────────────

describe("key v4 — versionado", () => {
  it("18 — MODEL_SET_VERSION distinto → key distinta", () => {
    expect(key({ versions: { modelSet: "vision:otro-modelo" } })).not.toBe(key())
    expect(CACHE_VERSIONS.modelSet).toContain("gemini-3.5-flash-lite") // FASE A: conjunto actual documentado
  })

  it("19 — PROMPT_VERSION distinto → key distinta (invalidación por prompt)", () => {
    expect(key({ versions: { prompt: "v999" } })).not.toBe(key())
  })

  it("20 — PIPELINE_VERSION distinto → key distinta (invalidación por postproceso)", () => {
    expect(key({ versions: { pipeline: "v999" } })).not.toBe(key())
  })
})

// ── Stream (21-22) ───────────────────────────────────────────────────────

describe("key v4 — máscara Stream (sin misses artificiales)", () => {
  const streamKey = (over: Partial<CacheKeyInput> = {}) => key({ flow: "stream", ...over })

  it("21 — campos que Stream NO consume no generan misses artificiales", () => {
    const a = streamKey({ age: "25-30", concerns: "acne", climate: "tropical", routine: "completa", historyRows: [row()] })
    const b = streamKey({ age: "51+", concerns: "arrugas", climate: "frio", routine: "minima", historyRows: [row({ skinType: "Seca" })] })
    const c = streamKey({ age: undefined, concerns: undefined, climate: undefined, routine: undefined, historyRows: undefined })
    expect(a).toBe(b)
    expect(a).toBe(c)
  })

  it("22 — inputs que SÍ afectan a Stream (fotos, usuario, flujo, versiones) → key distinta", () => {
    expect(streamKey({ photosBase64: ["otra-foto"] })).not.toBe(streamKey())
    expect(streamKey({ userId: "user-2" })).not.toBe(streamKey())
    expect(streamKey({ clientId: "client-2" })).not.toBe(streamKey()) // clientId sí viaja (hasheado)
    expect(streamKey({ versions: { prompt: "v999" } })).not.toBe(streamKey())
    expect(streamKey()).not.toBe(key()) // flujo main
  })
})

// ── Validación runtime (23-30) ───────────────────────────────────────────

describe("validateCachedValue — un resultado inválido NUNCA es HIT", () => {
  it("23 — JSON corrupto → inválido (null)", () => {
    expect(validateCachedValue("{not-json{{")).toBeNull()
    expect(validateCachedValue(undefined)).toBeNull()
    expect(validateCachedValue(123)).toBeNull()
  })

  it("24 — JSON parseable pero incompatible → inválido", () => {
    expect(validateCachedValue(JSON.stringify({ observations: {}, recommendations: [] }))).toBeNull()
    expect(validateCachedValue(JSON.stringify({ skinType: "Mixta" }))).toBeNull() // sin arrays obligatorios
  })

  it("25 — array en la raíz → inválido", () => {
    expect(validateCachedValue(JSON.stringify([{ observations: [] }]))).toBeNull()
    expect(validateCachedValue(JSON.stringify("hola"))).toBeNull()
  })

  it("26 — campos obligatorios ausentes → inválido", () => {
    expect(validateCachedValue(JSON.stringify({ skinType: "Mixta", recommendations: [] }))).toBeNull()
    expect(validateCachedValue(JSON.stringify({ skinType: "Mixta", observations: [] }))).toBeNull()
  })

  it("27 — tipos incorrectos → inválido", () => {
    expect(validateCachedValue(JSON.stringify({ observations: "str", recommendations: [] }))).toBeNull()
    expect(validateCachedValue(JSON.stringify({ observations: [], recommendations: [], skinType: 123 }))).toBeNull()
    expect(validateCachedValue(JSON.stringify({ observations: [], recommendations: [], routine: ["no", "array"] }))).toBeNull()
    expect(validateCachedValue(JSON.stringify({ observations: [42], recommendations: [] }))).toBeNull()
  })

  it("28 — valor superior a 512 KB → inválido (chequeo antes de parsear)", () => {
    const big = JSON.stringify({ observations: ["x".repeat(600 * 1024)], recommendations: [] })
    expect(big.length).toBeGreaterThan(512 * 1024)
    expect(validateCachedValue(big)).toBeNull()
  })

  it("29 — campos opcionales legítimos → aceptados", () => {
    expect(validateCachedValue(JSON.stringify(VALID_RESULT))).not.toBeNull()
    // mínimo válido: solo los obligatorios
    expect(validateCachedValue(JSON.stringify({ observations: [], recommendations: [] }))).not.toBeNull()
  })

  it("30 — resultado válido → HIT (roundtrip set→get con TTL 24h)", async () => {
    const k = key()!
    await setCachedAnalysis(k, VALID_RESULT)
    expect(m.cache.upsert).toHaveBeenCalledTimes(1)
    const created = m.cache.upsert.mock.calls[0][0].create
    expect(created.key).toBe(k)
    const ttlMs = created.expiresAt.getTime() - Date.now()
    expect(ttlMs).toBeGreaterThan(23 * 60 * 60 * 1000) // ~24h
    expect(ttlMs).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 5000)

    m.cache.findUnique.mockResolvedValue({ key: k, value: created.value, expiresAt: created.expiresAt })
    const got = await getCachedAnalysis(k)
    expect(got).toMatchObject({ skinType: "Mixta", confidence: "Alta" })
    expect(m.cache.deleteMany).not.toHaveBeenCalled()
  })

  it("bonus — setCachedAnalysis NO almacena resultados estructuralmente inválidos", async () => {
    await setCachedAnalysis(key()!, { skinType: "Mixta" } as Record<string, unknown>)
    expect(m.cache.upsert).not.toHaveBeenCalled()
  })
})

// ── TTL y purga segura (31-33) ───────────────────────────────────────────

describe("TTL y purga condicionada", () => {
  it("31 — entrada expirada → MISS + borrado CONDICIONAL por expiresAt leído", async () => {
    const k = key()!
    const pastExpiry = new Date(Date.now() - 1000)
    m.cache.findUnique.mockResolvedValue({ key: k, value: JSON.stringify(VALID_RESULT), expiresAt: pastExpiry })
    expect(await getCachedAnalysis(k)).toBeNull()
    expect(m.cache.deleteMany).toHaveBeenCalledWith({ where: { key: k, expiresAt: pastExpiry } })
  })

  it("32 — entrada corrupta → MISS + borrado CONDICIONAL por value leído", async () => {
    const k = key()!
    const corrupt = "{corrupto-{{"
    const future = new Date(Date.now() + 60_000)
    m.cache.findUnique.mockResolvedValue({ key: k, value: corrupt, expiresAt: future })
    expect(await getCachedAnalysis(k)).toBeNull()
    expect(m.cache.deleteMany).toHaveBeenCalledWith({ where: { key: k, value: corrupt } })
  })

  it("33 — una limpieza basada en lectura antigua NUNCA elimina la entrada nueva (predicado condicional)", async () => {
    const k = key()!
    // Escenario: leemos el valor corrupto V1; OTRA solicitud escribe V2 antes
    // de nuestro deleteMany → el WHERE exige value=V1 → count0 → V2 sobrevive.
    const v1 = "{corrupto-V1"
    const future = new Date(Date.now() + 60_000)
    m.cache.findUnique.mockResolvedValue({ key: k, value: v1, expiresAt: future })
    m.cache.deleteMany.mockResolvedValue({ count: 0 }) // no matcheó: la fila cambió
    expect(await getCachedAnalysis(k)).toBeNull() // MISS, sin efectos
    const where = m.cache.deleteMany.mock.calls[0][0].where
    expect(where).toMatchObject({ key: k, value: v1 }) // ← el guard condicional existe
    // Y si lo que hay ahora es VÁLIDO, ni siquiera se intenta borrar:
    m.cache.findUnique.mockResolvedValue({ key: k, value: JSON.stringify(VALID_RESULT), expiresAt: future })
    expect(await getCachedAnalysis(k)).toMatchObject({ skinType: "Mixta" })
    expect(m.cache.deleteMany).toHaveBeenCalledTimes(1) // solo el del intento anterior
  })
})
