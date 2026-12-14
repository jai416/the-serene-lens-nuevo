import { db } from "@/lib/db"
import { basePlan, getPlan, PACK_EXPIRY_DAYS } from "@/lib/pricing"
import { isRefundEligible } from "@/lib/analysis-jobs"
import { logger } from "@/lib/logger"
import type { Prisma, PrismaClient } from "@/generated/prisma/client"

/**
 * M3.5.21 F2 — cliente de datos para las operaciones de cuota: por defecto el
 * singleton `db`; la cola de análisis pasa SU transacción para que el cargo
 * se confirme ATÓMICAMENTE con la creación del job (sin ventana de job sin
 * cargo ni cargo sin job).
 */
export type UsageDbClient = Prisma.TransactionClient | PrismaClient

function getPackCutoff(): Date {
  return new Date(Date.now() - PACK_EXPIRY_DAYS * 24 * 60 * 60 * 1000)
}

/**
 * Inicio del mes siguiente: se sella `analysisResetAt` al consumir cuota
 * para que el plan FREE se reinicie el día 1 (la promesa comercial es
 * "N análisis al mes", no "N por día").
 */
function startOfNextMonth(from = new Date()): Date {
  return new Date(from.getFullYear(), from.getMonth() + 1, 1, 0, 0, 0, 0)
}

export async function getUsageInfo(userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      plan: true,
      analysisLimit: true,
      analysisUsed: true,
      analysisResetAt: true,
    },
  })

  if (!user) return null

  const plan = getPlan(user.plan)
  const isUnlimited = plan?.analysesPerMonth === -1

  const cutoff = getPackCutoff()
  const packAnalyses = await db.purchasePack.aggregate({
    where: { userId, status: "completed", createdAt: { gte: cutoff } },
    _sum: { analyses: true },
  })

  const packUsage = await db.usageTracking.count({
    where: { userId, type: "pack" },
  })

  const monthlyLimit = isUnlimited ? Infinity : (plan?.analysesPerMonth ?? 1)
  const monthlyUsed = isUnlimited ? 0 : user.analysisUsed
  const monthlyRemaining = isUnlimited ? Infinity : Math.max(0, monthlyLimit - monthlyUsed)

  const packTotal = packAnalyses._sum.analyses ?? 0
  const packRemaining = Math.max(0, packTotal - packUsage)

  return {
    plan: user.plan,
    isUnlimited,
    monthlyLimit,
    monthlyUsed,
    monthlyRemaining,
    packTotal,
    packRemaining,
    totalRemaining: isUnlimited ? Infinity : monthlyRemaining + packRemaining,
  }
}

/**
 * RETIRADO — `checkDailyLimit` (tope de 3 análisis POR DÍA).
 *
 * Por qué se retira: el tope se aplicaba a TODOS los planes salvo
 * Esteticista y, además, también a los planes ilimitados. Eso
 * contradecía dos promesas del producto:
 *   · FREE: "3 análisis al mes" (el código ponía 3 al día);
 *   · Premium/Pro/Pro+: "análisis ilimitados" (el código ponía 3 al día).
 *
 * Ahora el único límite es el MENSUAL del plan (`analysesPerMonth`),
 * con reinicio el día 1 (`analysisResetAt`). Para FREE el mensual (3)
 * es más restrictivo que el diario, así que no se pierde el anti-abuso.
 * La bandera `daily_analysis_limit` queda sin uso en código.
 */

export async function checkAndDeductUsage(
  userId: string,
  opts?: { jobId?: string },
  client: UsageDbClient = db
): Promise<{ allowed: boolean; error?: string }> {
  const jobId = opts?.jobId ?? null
  const user = await client.user.findUnique({
    where: { id: userId },
    select: {
      plan: true,
      analysisLimit: true,
      analysisUsed: true,
      analysisResetAt: true,
    },
  })

  if (!user) return { allowed: false, error: "Usuario no encontrado" }

  const plan = getPlan(user.plan)
  const isUnlimited = plan?.analysesPerMonth === -1

  if (isUnlimited) {
    // Los planes ilimitados (Premium/Pro/Pro+/Esteticista) NO tienen tope
    // mensual ni diario: "ilimitados" significa ilimitados.
    await client.usageTracking.create({
      data: { userId, type: "analysis", jobId },
    })
    return { allowed: true }
  }

  const now = new Date()
  // Reinicio MENSUAL (día 1): el plan FREE incluye N análisis al mes.
  let used = user.analysisUsed
  let resetAt = user.analysisResetAt
  if (resetAt && now > resetAt) {
    used = 0
    resetAt = null
    await client.user.update({
      where: { id: userId },
      data: { analysisUsed: 0, analysisResetAt: null },
    })
  }

  const monthlyLimit = plan?.analysesPerMonth ?? 1
  const monthlyRemaining = Math.max(0, monthlyLimit - used)

  const cutoff = getPackCutoff()
  const packResult = await client.purchasePack.aggregate({
    where: { userId, status: "completed", createdAt: { gte: cutoff } },
    _sum: { analyses: true },
  })
  const packTotal = packResult._sum.analyses ?? 0
  const packUsage = await client.usageTracking.count({
    where: { userId, type: "pack" },
  })
  const packRemaining = Math.max(0, packTotal - packUsage)

  const totalRemaining = monthlyRemaining + packRemaining

  if (totalRemaining <= 0) {
    const error =
      basePlan(user.plan) === "FREE"
        ? `Has alcanzado los ${monthlyLimit} análisis incluidos en tu plan gratuito. Se reinician el día 1 del próximo mes.`
        : "Has alcanzado tu límite de análisis. Adquiere un plan o pack para continuar."
    return { allowed: false, error }
  }

  if (packRemaining > 0) {
    await client.usageTracking.create({
      data: { userId, type: "pack", jobId },
    })
  } else {
    await client.user.update({
      where: { id: userId },
      data: { analysisUsed: { increment: 1 }, analysisResetAt: resetAt ?? startOfNextMonth() },
    })
  }

  return { allowed: true }
}

/**
 * M3.5.21 F3/F6 — Reembolso IDEMPOTENTE de cuota para fallos terminales.
 *
 * - Solo jobs `FAILED` sin análisis materializado (nunca si el usuario
 *   recibió su resultado; nunca dos veces: la bandera `quotaRefundedAt` se
 *   marca con UPDATE condicional dentro de la MISMA transacción que el
 *   reembolso → si algo falla, rollback completo y se reintenta en el
 *   siguiente barrido (los errores de infraestructura no consumen la cuota
 *   definitivamente).
 * - F3/F7 — ¿existe ya un `SkinAnalysis` con este `jobId` (crash entre
 *   materializar y vincular)? → se VINCULA el job a ese análisis y NO se
 *   reembolsa (el usuario sí recibió su resultado).
 * - F6 — el resultado refleja el EFECTO REAL en BD:
 *     · cargo localizado (fila usageTracking con jobId) → se borra → true;
 *     · plan limitado → decremento protegido `analysisUsed > 0` con count
 *       VERIFICADO: `count === 0` ⇒ `refunded:false, reason:"sin_efecto"`
 *       (la bandera queda puesta = resolución duradera, sin cuota devuelta);
 *     · plan ilimitado SIN fila de cargo (legado) → nada que devolver ⇒
 *       `false/"sin_efecto"` JAMÁS `true` falso;
 *     · bandera ya puesta por otro proceso → `true/"ya_reembolsado"`
 *       (reembolso previo confirmado, no un segundo efecto).
 * - Localiza el cargo por `jobId` (filas usageTracking creadas con jobId);
 *   para planes limitados (incremento sin fila) decrementa `analysisUsed`
 *   con protección contra negativos.
 */
export async function refundJobUsage(job: { id: string; userId: string }): Promise<{ refunded: boolean; reason?: string }> {
  const row = await db.analysisJob.findUnique({
    where: { id: job.id },
    select: { id: true, userId: true, status: true, quotaRefundedAt: true, analysisId: true, result: true },
  })
  if (!row) return { refunded: false, reason: "job_inexistente" }
  if (row.quotaRefundedAt) return { refunded: true, reason: "ya_reembolsado" } // F6: confirmado previamente
  if (!isRefundEligible(row)) return { refunded: false, reason: "no_elegible" }

  // F3/F7 — el análisis YA existe (crash materializar→vincular): vincular y
  // jamás reembolsar un resultado que sí se entregó.
  const orphan = await db.skinAnalysis.findFirst({ where: { jobId: job.id }, select: { id: true } })
  if (orphan) {
    await db.analysisJob.updateMany({
      where: { id: row.id, analysisId: null },
      data: { analysisId: orphan.id, status: "COMPLETED", error: null, leaseUntil: null },
    })
    return { refunded: false, reason: "ya_entregado" }
  }

  try {
    let outcome: "efectivo" | "sin_efecto" = "sin_efecto"
    await db.$transaction(async (tx) => {
      //1) bandera idempotente (solo1 ganador; dentro de la transacción).
      //   N2: el WHERE re-valida el ESTADO PERSISTIDO ACTUAL bajo el lock de
      //   fila — el flag solo se pues si el job sigue FAILED y SIN resultado
      //   (una comprobación previa fuera de la tx no bastaría).
      const flagged = await tx.analysisJob.updateMany({
        where: { id: row.id, quotaRefundedAt: null, status: "FAILED", result: null },
        data: { quotaRefundedAt: new Date() },
      })
      if (flagged.count !== 1) throw new Error("Ya reembolsado")

      //2) localizar y revertir el cargo de ESTE job
      const cargo = await tx.usageTracking.findFirst({
        where: { jobId: row.id, type: { in: ["analysis", "pack"] } },
      })
      if (cargo) {
        await tx.usageTracking.delete({ where: { id: cargo.id } })
        outcome = "efectivo"
        return
      }

      //3) sin fila de cargo: ¿plan ilimitado? → nunca hubo incremento mensual
      const user = await tx.user.findUnique({ where: { id: row.userId }, select: { plan: true } })
      if (user && getPlan(user.plan)?.analysesPerMonth === -1) {
        outcome = "sin_efecto" // F6: plan ilimitado legado → NADA que devolver
        return
      }

      //4) plan limitado: incremento sin fila → decremento protegido con count REAL
      const dec = await tx.user.updateMany({
        where: { id: row.userId, analysisUsed: { gt: 0 } },
        data: { analysisUsed: { decrement: 1 } },
      })
      outcome = dec.count === 1 ? "efectivo" : "sin_efecto" // F6: count===0 explícito
    })
    if (outcome === "sin_efecto") {
      // La bandera YA quedó puesta (resolución duradera para el cleanup), pero
      // no se devolvió cuota: el log y el resultado lo dicen con exactitud.
      logger.warn("Reembolso sin efecto real (sin cargo ni contador que decrementar)", { jobId: row.id })
      return { refunded: false, reason: "sin_efecto" }
    }
    return { refunded: true }
  } catch (e) {
    if (e instanceof Error && e.message === "Ya reembolsado") {
      // count=0 puede ser (a) otro proceso puso la bandera (reembolso
      // confirmado), (b) el JOB CAMBIÓ de estado (entregado por un worker
      // rezagado), (c) apareció un RESULTADO pendiente de materializar o un
      // análisis asociado. Se DISTINGUE con una re-lectura: jamás se reporta
      // un reembolso que no ocurrió ni uno que no hizo falta (N2).
      const after = await db.analysisJob.findUnique({
        where: { id: row.id },
        select: { quotaRefundedAt: true, status: true, analysisId: true, result: true },
      })
      if (after?.quotaRefundedAt) return { refunded: true, reason: "ya_reembolsado" } // (a) confirmado
      if (after?.analysisId) return { refunded: false, reason: "ya_entregado" } // (b) entregado
      if (after?.result) return { refunded: false, reason: "resultado_pendiente" } // (c) N2: recuperar, no reembolsar
      return { refunded: false, reason: "estado_cambio" } // el job avanzó sin reembolso
    }
    // Otro fallo → sin cambios (rollback) → reintento futuro si aplica
    return { refunded: false, reason: e instanceof Error ? e.message.slice(0, 60) : "error" }
  }
}
