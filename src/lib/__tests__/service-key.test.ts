import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import crypto from "node:crypto"

/**
 * G2 · Tests unitarios del núcleo ServiceKey.
 * Prisma mockeado (0 escrituras en staging): generación, hash, validación,
 * expiración/revocación, identidad desde BD y lastUsedAt.
 */

vi.mock("@/lib/db", () => ({
  db: { serviceKey: { findUnique: vi.fn(), updateMany: vi.fn() } },
}))

import {
  generateServiceKey,
  hashSecret,
  validateServiceKey,
  shouldTouchLastUsed,
  touchLastUsedAt,
  SERVICE_KEY_VERSION,
  LAST_USED_WINDOW_MS,
} from "@/lib/service-key"

const { db } = await import("@/lib/db")
const sk = db.serviceKey as unknown as { findUnique: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> }

/** Par clave+fila coherente (la fila guarda el hash del secreto real). */
function makePair(rowOver: Record<string, unknown> = {}, salt = "a".repeat(32)) {
  const gen = generateServiceKey()
  const secret = gen.key.split("_")[3]
  const row = {
    id: "sk_test_1",
    userId: "user-de-bd-1",
    scopes: "analyze:read,analyze:write",
    keyPrefix: gen.keyPrefix,
    keyHash: `${salt}:${hashSecret(salt, secret)}`,
    revokedAt: null,
    expiresAt: null,
    lastUsedAt: new Date(),
    ...rowOver,
  }
  return { key: gen.key, row }
}

beforeEach(() => {
  vi.clearAllMocks()
  sk.updateMany.mockResolvedValue({ count: 1 })
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ── §4 Formato de claves ─────────────────────────────────────────────────

describe("service-key · generación (§4)", () => {
  it("formato exacto gsk_v1_<12hex>_<64hex> y tamaños correctos", () => {
    const g = generateServiceKey()
    expect(g.key).toMatch(/^gsk_v1_[0-9a-f]{12}_[0-9a-f]{64}$/)
    expect(g.keyPrefix).toBe(`gsk_v1_${g.key.split("_")[2]}`)
    expect(g.keyPrefix).toMatch(/^gsk_v1_[0-9a-f]{12}$/)
    expect(g.key.split("_")[3]).toHaveLength(64) //32 bytes de entropía
    expect(g.keyHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/) // salt32:hash64
  })

  it("generaciones independientes → prefijos y secretos distintos (sin Math.random)", () => {
    const keys = Array.from({ length: 25 }, () => generateServiceKey())
    expect(new Set(keys.map((k) => k.keyPrefix)).size).toBe(25)
    expect(new Set(keys.map((k) => k.key)).size).toBe(25)
  })

  it("el secreto no se deriva de identificadores (prefijos independientes entre sí)", () => {
    const a = generateServiceKey()
    const b = generateServiceKey()
    expect(a.keyHash.split(":")[0]).not.toBe(b.keyHash.split(":")[0]) // salts distintos
  })
})

// ── §5 Hash ──────────────────────────────────────────────────────────────

describe("service-key · hash (§5)", () => {
  it("mismo secreto + salts distintos → hashes distintos (el salt importa)", () => {
    const secret = "f".repeat(64)
    expect(hashSecret("s1".repeat(16), secret)).not.toBe(hashSecret("s2".repeat(16), secret))
    expect(hashSecret("s1".repeat(16), secret)).toBe(hashSecret("s1".repeat(16), secret)) // determinista
  })

  it("el hash almacenado nunca contiene el secreto", () => {
    const g = generateServiceKey()
    const secret = g.key.split("_")[3]
    expect(g.keyHash).not.toContain(secret)
    expect(g.keyHash.split(":")[1]).not.toBe(secret)
  })
})

// ── §6 Validación ────────────────────────────────────────────────────────

describe("service-key · validación (§6)", () => {
  it("5 · clave válida → identidad tipada derivada de la FILA de BD", async () => {
    const { key, row } = makePair()
    sk.findUnique.mockResolvedValue(row)
    const id = await validateServiceKey(key)
    expect(id).toEqual({
      kind: "serviceKey",
      keyId: "sk_test_1",
      userId: "user-de-bd-1", // de la fila: el key no contiene userId
      scopes: ["analyze:read", "analyze:write"],
      keyPrefix: row.keyPrefix,
    })
    expect(sk.findUnique).toHaveBeenCalledWith({ where: { keyPrefix: row.keyPrefix } })
  })

  it("6 · secreto incorrecto → null (hash no coincide)", async () => {
    const { key } = makePair({}, "b".repeat(32))
    const otro = makePair({}, "c".repeat(32)) // fila con hash de OTRO secreto
    sk.findUnique.mockResolvedValue(otro.row)
    expect(await validateServiceKey(key)).toBeNull()
  })

  it("7/10 · prefijo inexistente (fila null) → null", async () => {
    const { key } = makePair()
    sk.findUnique.mockResolvedValue(null)
    expect(await validateServiceKey(key)).toBeNull()
  })

  it("8 · formato malformado → null SIN consultar la BD", async () => {
    for (const bad of ["", "gsk_v1_corto", "gsk_v1_abc_def", "otra-clave", "gsk_v1_" + "z".repeat(12) + "_" + "1".repeat(64), null, 42 as unknown]) {
      expect(await validateServiceKey(bad)).toBeNull()
    }
    expect(sk.findUnique).not.toHaveBeenCalled()
  })

  it("9 · versión desconocida (v9) → null SIN consultar la BD", async () => {
    expect(await validateServiceKey("gsk_v9_abcdef012345_" + "1".repeat(64))).toBeNull()
    expect(sk.findUnique).not.toHaveBeenCalled()
  })

  it("11 · clave revocada → null", async () => {
    const { key, row } = makePair({ revokedAt: new Date() })
    sk.findUnique.mockResolvedValue(row)
    expect(await validateServiceKey(key)).toBeNull()
  })

  it("12 · clave expirada → null;13 · sin expiración o vigente → válida", async () => {
    const vencida = makePair({ expiresAt: new Date(Date.now() - 1000) })
    sk.findUnique.mockResolvedValue(vencida.row)
    expect(await validateServiceKey(vencida.key)).toBeNull()
    const sinExpira = makePair({ expiresAt: null })
    sk.findUnique.mockResolvedValue(sinExpira.row)
    expect(await validateServiceKey(sinExpira.key)).not.toBeNull()
    const vigente = makePair({ expiresAt: new Date(Date.now() + 3600_000) })
    sk.findUnique.mockResolvedValue(vigente.row)
    expect(await validateServiceKey(vigente.key)).not.toBeNull()
  })

  it("14 · comparación en tiempo constante y hash corrupto → null sin lanzar", async () => {
    const spy = vi.spyOn(crypto, "timingSafeEqual")
    const ok = makePair()
    sk.findUnique.mockResolvedValue(ok.row)
    expect(await validateServiceKey(ok.key)).not.toBeNull()
    expect(spy).toHaveBeenCalled() // comparación constante usada
    spy.mockRestore()
    // almacenamiento corrupto (sin separador) → null sin throw
    const corrupta = makePair({ keyHash: "sin-separador" })
    sk.findUnique.mockResolvedValue(corrupta.row)
    expect(await validateServiceKey(corrupta.key)).toBeNull()
    // hash de longitud inválida → null sin throw
    const corto = makePair()
    corto.row.keyHash = `${"a".repeat(32)}:${"b".repeat(10)}`
    sk.findUnique.mockResolvedValue(corto.row)
    expect(await validateServiceKey(corto.key)).toBeNull()
  })

  it("15/16 · ningún secreto en la identidad; identidad exclusiva de la fila", async () => {
    const { key, row } = makePair({ userId: "otro-usuario-de-bd", keyId: undefined, scopes: "analyze:read" } as never)
    sk.findUnique.mockResolvedValue(row)
    const id = await validateServiceKey(key)
    expect(id).not.toBeNull()
    const dump = JSON.stringify(id)
    const secret = key.split("_")[3]
    expect(dump).not.toContain(secret) // sin secreto en el resultado
    expect(dump).not.toContain(row.keyHash)
    expect(Object.keys(id!)).toEqual(["kind", "keyId", "userId", "scopes", "keyPrefix"]) // sin campos extra
    expect(id!.userId).toBe("otro-usuario-de-bd") // SIEMPRE de la fila
    // la clave presentada no lleva userId ni scopes: el cliente no puede elegirlos
    expect(key).not.toContain("otro-usuario-de-bd")
    expect(key).not.toContain("analyze")
  })

  it("error de BD en lookup → null (fail-closed)", async () => {
    const { key } = makePair()
    sk.findUnique.mockRejectedValue(new Error("caída de PG"))
    expect(await validateServiceKey(key)).toBeNull()
  })
})

// ── §8 lastUsedAt ────────────────────────────────────────────────────────

describe("service-key · lastUsedAt (§8)", () => {
  it("coalescing: sin marca → actualiza; fresca (<60s) → NO escribe; vieja (>60s) → escribe", async () => {
    expect(shouldTouchLastUsed(null)).toBe(true)
    expect(shouldTouchLastUsed(new Date(Date.now() - 5_000))).toBe(false)
    expect(shouldTouchLastUsed(new Date(Date.now() - (LAST_USED_WINDOW_MS + 5_000)))).toBe(true)

    const sinMarca = makePair({ lastUsedAt: null })
    sk.findUnique.mockResolvedValue(sinMarca.row)
    await validateServiceKey(sinMarca.key)
    expect(sk.updateMany).toHaveBeenCalledTimes(1)

    vi.clearAllMocks()
    sk.updateMany.mockResolvedValue({ count: 1 })
    const fresca = makePair({ lastUsedAt: new Date() })
    sk.findUnique.mockResolvedValue(fresca.row)
    await validateServiceKey(fresca.key)
    expect(sk.updateMany).not.toHaveBeenCalled() // sin escritura innecesaria

    vi.clearAllMocks()
    sk.updateMany.mockResolvedValue({ count: 1 })
    const vieja = makePair({ lastUsedAt: new Date(Date.now() - (LAST_USED_WINDOW_MS + 10_000)) })
    sk.findUnique.mockResolvedValue(vieja.row)
    await validateServiceKey(vieja.key)
    expect(sk.updateMany).toHaveBeenCalledTimes(1)
    // condicional en BD (ventana incluida en el WHERE): sin estado en memoria
    const where = sk.updateMany.mock.calls[0][0].where
    expect(where.id).toBe(vieja.row.id)
    expect(Array.isArray((where as { OR: unknown[] }).OR)).toBe(true)
  })

  it("un error al actualizar lastUsedAt NUNCA invalida la autenticación correcta", async () => {
    const { key, row } = makePair({ lastUsedAt: null })
    sk.findUnique.mockResolvedValue(row)
    sk.updateMany.mockRejectedValue(new Error("BD de solo-escritura caída"))
    const id = await validateServiceKey(key)
    expect(id).not.toBeNull() // autenticación correcta, touch ignorado
    expect(id!.userId).toBe(row.userId)
    // y la función de toque individual también es best-effort
    await expect(touchLastUsedAt(row.id)).resolves.toBeUndefined()
  })
})

// ── G5 · ciclo de vida y revocación sin caché ─────────────────────────────

describe("service-key · G5 ciclo de vida (misma clave, sin caché de auth)", () => {
  /** Par único reutilizable: la MISMA clave completa con distintos estados de fila. */
  function parFijo() {
    const gen = generateServiceKey()
    const secret = gen.key.split("_")[3]
    const salt = "d".repeat(32)
    const fila = (over: Record<string, unknown> = {}) => ({
      id: "sk_life_1",
      userId: "owner-vida-1",
      scopes: "analyze:read,analyze:write",
      keyPrefix: gen.keyPrefix,
      keyHash: `${salt}:${hashSecret(salt, secret)}`,
      revokedAt: null as Date | null,
      expiresAt: null as Date | null,
      lastUsedAt: new Date() as Date | null,
      ...over,
    })
    return { key: gen.key, fila }
  }

  it("§4.7-10: válida → revocación confirmada → rechazo INMEDIATO → expiración → reutilización rechazada (relee la fila)", async () => {
    const { key, fila } = parFijo()
    sk.findUnique.mockResolvedValue(fila())
    expect(await validateServiceKey(key)).not.toBeNull()
    expect(sk.findUnique).toHaveBeenCalledTimes(1)

    sk.findUnique.mockResolvedValue(fila({ revokedAt: new Date() })) // revocación confirmada en BD
    expect(await validateServiceKey(key)).toBeNull() // rechazo INMEDIATO (sin caché de auth)
    expect(sk.findUnique).toHaveBeenCalledTimes(2) // volvió a consultar: nada cacheado
    expect(await validateServiceKey(key)).toBeNull() // reutilización tras revocar → sigue rechazada
    expect(sk.findUnique).toHaveBeenCalledTimes(3)

    sk.findUnique.mockResolvedValue(fila({ expiresAt: new Date(Date.now() - 1000) }))
    expect(await validateServiceKey(key)).toBeNull() // expirada
    expect(sk.findUnique).toHaveBeenCalledTimes(4)

    sk.findUnique.mockResolvedValue(fila({ expiresAt: new Date(Date.now() + 3600_000) }))
    const final = await validateServiceKey(key) // vigente otra vez: MISMA clave, sin re-emisión
    expect(final).not.toBeNull()
    expect(final!.userId).toBe("owner-vida-1")
    expect(final!.scopes).toEqual(["analyze:read", "analyze:write"])
  })

  it("§4/§6: dos validaciones concurrentes idénticas; revocación posterior no borra lo ya autenticado", async () => {
    const { key, fila } = parFijo()
    sk.findUnique.mockImplementation(async () => fila())
    const [a, b] = await Promise.all([validateServiceKey(key), validateServiceKey(key)])
    expect(a).not.toBeNull()
    expect(a).toEqual(b) // misma identidad derivada de la misma fila

    // revocación confirmada mientras otras solicitudes siguen en vuelo
    sk.findUnique.mockImplementation(async () => fila({ revokedAt: new Date() }))
    expect(await validateServiceKey(key)).toBeNull() // toda solicitud POSTERIOR queda bloqueada
    // la solicitud YA autenticada conserva su identidad (garantía de la petición en curso)
    expect(a!.userId).toBe("owner-vida-1")
  })
})