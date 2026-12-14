import { describe, it, expect, beforeAll, afterAll } from "vitest"
import {
  assertStagingEnv,
  getPrisma,
  idN,
  track,
  cleanupTracked,
  safeErr,
  newExtraClient,
  closeExtraClients,
  sleep
} from "./pg-harness"

/**
 * SONDEO DIAGNÓSTICO (NO cuenta dentro de los49 escenarios).
 * Objetivo: identificar con precisión qué consulta/ruta produce cada
 * anomalía observada en PG-A, contra PostgreSQL real de staging.
 */

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }
const H = { current: null as AnyDb | null }

beforeAll(async () => {
  assertStagingEnv()
  H.current = await getPrisma()
})

afterAll(async () => {
  await cleanupTracked(H.current as AnyDb)
  await closeExtraClients()
})

describe("sondeo diagnóstico", () => {
  it("P1 — SET LOCAL literal (sin interpolación) dentro de transacción", async () => {
    const db = H.current as AnyDb
    let outcome = ""
    try {
      await (db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }).$transaction(
        async (t) => {
          await (t as AnyDb).$queryRaw`SET LOCAL lock_timeout = '3000ms'`
          return null
        }
      )
      outcome = "OK"
    } catch (e) {
      outcome = `ERROR: ${safeErr(e)}`
    }
    console.log("[P1]", outcome)
    expect(outcome).toBe("OK")
  })

  it("P2 — SET LOCAL CON interpolación (la forma exacta de queue.ts:130)", async () => {
    const LOCK_TIMEOUT_MS = 3000
    const db = H.current as AnyDb
    let outcome = ""
    try {
      await (db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }).$transaction(
        async (t) => {
          await (t as AnyDb).$queryRaw`SET LOCAL lock_timeout = '${LOCK_TIMEOUT_MS}ms'`
          return null
        }
      )
      outcome = "OK"
    } catch (e) {
      outcome = `ERROR: ${safeErr(e)}`
    }
    console.log("[P2]", outcome)
    // Se espera la reproducción del08P01 observado en A3/A5/A12
    expect(outcome).toContain("ERROR")
    expect(outcome).toContain("bind message")
  })

  it("P3 — advisory lock vía $queryRaw (devuelve void: ¿lo deserializa Prisma?)", async () => {
    const db = H.current as AnyDb
    let outcome = ""
    try {
      await (db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }).$transaction(
        async (t) => {
          await (t as AnyDb).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"sondeo-lock"})::bigint)`
          return null
        }
      )
      outcome = "OK"
    } catch (e) {
      outcome = `ERROR: ${safeErr(e)}`
    }
    console.log("[P3]", outcome)
    // Documenta el defecto I-2 ORIGINAL (patrón sin ::text): error void esperado
    expect(outcome).toContain("ERROR")
    expect(outcome).toContain("void")
  })

  it("P5 — advisory lock y sleep con CAST ::text (patrón propuesto para el holder)", async () => {
    const db = H.current as AnyDb
    let outcome = ""
    try {
      await (db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }).$transaction(
        async (t) => {
          await (t as AnyDb).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"sondeo-cast"})::bigint)::text`
          await (t as AnyDb).$queryRaw`SELECT pg_sleep(0)::text`
          return null
        }
      )
      outcome = "OK"
    } catch (e) {
      outcome = `ERROR: ${safeErr(e)}`
    }
    console.log("[P5]", outcome)
    expect(outcome).toBe("OK")
  })

  it("P4 — diary upsert con feeling VÁLIDO (¿falla también sin NaN?)", async () => {
    const uid = idN("probe-user")
    await (H.current as AnyDb).user.create({ data: { id: uid, email: `${uid}@it.local` } } as never)
    track("user", uid)
    let outcome = ""
    try {
      await (H.current as AnyDb).skinDiary.upsert({
        where: { userId_date: { userId: uid, date: new Date() } },
        update: { feeling: 50, notes: "probe" },
        create: { userId: uid, date: new Date(), feeling: 50, notes: "probe" }
      } as never)
      outcome = "OK"
    } catch (e) {
      outcome = `ERROR: ${safeErr(e)}`
    }
    console.log("[P4]", outcome)
    expect(outcome).toBe("OK")
  })

  // ── GATE3-FIX §5: validación previa de I-1/I-2 ─────────────────────────

  it("P6 — I-1 corregido: lock_timeout con set_config parametrizado (bind) y con efecto real", async () => {
    const db = H.current as AnyDb
    let setting = ""
    await (db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }).$transaction(
      async (t) => {
        await (t as AnyDb).$queryRaw`SELECT set_config('lock_timeout', ${"3000ms"}, true)::text`
        const rows = (await (t as AnyDb).$queryRaw`SELECT current_setting('lock_timeout') AS v`) as Array<{ v: string }>
        setting = rows[0].v
        return null
      }
    )
    console.log("[P6] lock_timeout =", setting)
    // PG normaliza la unidad: "3000ms" se almacena/lee como "3s"
    expect(["3s", "3000ms"]).toContain(setting) // set_config(..., is_local=true) tiene efecto dentro de la tx (equivalente a SET LOCAL)
  })

  it("P7 — I-2 corregido: dos transacciones INDEPENDIENTES se bloquean y el lock se libera al COMMIT", async () => {
    const db = H.current as AnyDb
    const holder = await newExtraClient()
    const K = "gate3fix-lock"
    let acquired = false
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    // holder: toma el lock y espera (tx abierta)
    const holderTx = (
      holder as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }
    ).$transaction(async (t) => {
      await (t as AnyDb).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${K})::bigint)::text`
      acquired = true
      release()
      await sleep(1500)
      return null
    })
    await gate
    expect(acquired).toBe(true)
    // otro intento (try) desde una conexión independiente → BLOCKED
    const blocked = await (
      db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }
    ).$transaction(async (t) => {
      const rows = (await (t as AnyDb)
        .$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext(${K})::bigint)::text AS r`) as Array<{ r: string }>
      return rows[0].r
    })
    console.log("[P7] mientras holder tiene el lock, try =", blocked)
    expect(blocked).toBe("false") // bloqueado de verdad
    await holderTx // COMMIT → libera
    const after = await (
      db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }
    ).$transaction(async (t) => {
      const rows = (await (t as AnyDb)
        .$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext(${K})::bigint)::text AS r`) as Array<{ r: string }>
      return rows[0].r
    })
    console.log("[P7] tras commit del holder, try =", after)
    expect(after).toBe("true") // liberado al commit
  })

  it("P8 — el lock se libera también al ABORTAR la transacción", async () => {
    const db = H.current as AnyDb
    const holder = await newExtraClient()
    const K = "gate3fix-abort"
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    const holderTx = (holder as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> })
      .$transaction(async (t) => {
        await (t as AnyDb).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${K})::bigint)::text`
        release()
        await sleep(800)
        throw new Error("aborto deliberado")
      })
      .catch(() => "abortado")
    await gate
    const blocked = await (
      db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }
    ).$transaction(async (t) => {
      const rows = (await (t as AnyDb)
        .$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext(${K})::bigint)::text AS r`) as Array<{ r: string }>
      return rows[0].r
    })
    expect(blocked).toBe("false") // aún retenido
    await holderTx // rollback del holder
    const after = await (
      db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }
    ).$transaction(async (t) => {
      const rows = (await (t as AnyDb)
        .$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext(${K})::bigint)::text AS r`) as Array<{ r: string }>
      return rows[0].r
    })
    console.log("[P8] tras abort del holder, try =", after)
    expect(after).toBe("true") // liberado al rollback
  })

  it("P9 — timeout efectivo con las instrucciones CORREGIDAS (55P03, sin cuelgue)", async () => {
    const db = H.current as AnyDb
    const holder = await newExtraClient()
    const K = "gate3fix-timeout"
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    const holderTx = (
      holder as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }
    ).$transaction(async (t) => {
      await (t as AnyDb).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${K})::bigint)::text`
      release()
      await sleep(3000)
      return null
    })
    await gate
    const start = Date.now()
    let err = ""
    try {
      await (db as never as { $transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }).$transaction(
        async (t) => {
          await (t as AnyDb).$queryRaw`SELECT set_config('lock_timeout', ${"1000ms"}, true)::text`
          await (t as AnyDb).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${K})::bigint)::text`
          return null
        }
      )
    } catch (e) {
      err = safeErr(e)
    }
    const elapsed = Date.now() - start
    console.log("[P9] error =", err.slice(0, 120), "| elapsed =", elapsed, "ms")
    expect(err).toMatch(/lock|55P03|timeout/i) // esperado: lock_not_available por lock_timeout
    expect(elapsed).toBeGreaterThanOrEqual(900) // esperó ~1s (timeout efectivo)
    expect(elapsed).toBeLessThan(2900) // y NO se colgó hasta el final del holder
    await holderTx
  }, 30000)

  it("P10 — add() CONCURRENTE con la corrección: sin job duplicado ni doble cargo", async () => {
    const db = H.current as AnyDb
    const uid = idN("p10")
    await (db as AnyDb).user.create({ data: { id: uid, email: `${uid}@it.local` } } as never)
    track("user", uid)
    const queue = (await import("@/lib/queue")).analysisQueue as never as {
      add: (...a: unknown[]) => Promise<{ jobId: string }>
    }
    const key = `p10${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    const files = () => [new File(["p10-" + uid], "photo.jpg", { type: "image/jpeg" })]
    const [a, b] = await Promise.all([
      queue.add(uid, files(), {}, { idempotencyKey: key }),
      queue.add(uid, files(), {}, { idempotencyKey: key })
    ])
    expect(a.jobId).toBe(b.jobId)
    expect(await (db as AnyDb).analysisJob.count({ where: { userId: uid } })).toBe(1)
    // El cargo del plan FREE es incremento de analysisUsed (sin fila UsageTracking):
    // un doble cargo lo dejaría en2 → "un solo cargo" demostrado en PG real.
    const u = (await (db as AnyDb).user.findUnique({ where: { id: uid } })) as Record<string, number>
    expect(u.analysisUsed).toBe(1)
    expect(await (db as AnyDb).usageTracking.count({ where: { userId: uid } })).toBe(0) // nada huérfano
    console.log("[P10]1 job,1 cargo (analysisUsed=1) bajo concurrencia real ✓")
  }, 30000)
})
