import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { logger } from "@/lib/logger"
import { verifyCronSecret } from "@/lib/cron-auth"
import { refundJobUsage } from "@/lib/usage"
import { isRefundEligible } from "@/lib/analysis-jobs"
import { analysisQueue } from "@/lib/queue"

/**
 * M3.5.21 F3/F4 — Limpieza de trabajos de análisis ANTIGUOS + resolución de
 * cargos pendientes.
 *
 * ORDEN (crítico — un job con cargo jamás se borra sin resolver su cuota):
 *  0) FAILED antiguos con `result` SIN materializar → se MATERIALIZAN desde
 *     el resultado persistido (NUNCA con IA) → quedan COMPLETED+analysisId.
 *     Así no se pierden fotos ni resultados y el job pasa a ser borrable.
 *  1) FAILED antiguos → reembolso idempotente (`refundJobUsage`); si el
 *     reembolso NO se confirma, el job SE CONSERVA (registro recuperable,
 *     se reintenta en la próxima ejecución). `refunded:false` NO es éxito.
 *  2) PENDING abandonados >7d → transición condicional a FAILED terminal
 *     (motivo CLEANUP_ABANDONED) + resolución de su cargo. Un PENDING con
 *     cargo jamás se borra sin pasar por aquí.
 *  3) Borrado SEGURO: solo >7d Y (COMPLETED ∨ FAILED con bandera de
 *     reembolso puesta ∨ FAILED entregado) Y sin resultado pendiente de
 *     materialización. Nunca PROCESSING (activo), nunca jobs jóvenes,
 *     NUNCA `SkinAnalysis` (histórico clínico intacto).
 *
 * Idempotente: transiciones condicionales + bandera de reembolso; una
 * ejecución interrumpida se retoma completa en la siguiente.
 */
const RETENTION_DAYS = 7
const TAKE = 100

export async function POST(req: Request) {
  try {
    if (!verifyCronSecret(req)) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 })
    }

    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000)
    const stats = { materialized: 0, refunded: 0, refundPending: 0, abandoned: 0, deleted: 0 }

    // ── 0) resultados persistidos sin materializar → entregarlos (sin IA) ──
    const toMaterialize = await db.analysisJob.findMany({
      where: { status: "FAILED", analysisId: null, result: { not: null }, createdAt: { lt: cutoff } },
      select: { id: true, userId: true, body: true, result: true, status: true, quotaRefundedAt: true, analysisId: true },
      take: TAKE,
    })
    for (const job of toMaterialize) {
      if (!job.result) continue
      try {
        await analysisQueue.materializeFromJob({ id: job.id, userId: job.userId, body: job.body, result: job.result })
        stats.materialized++
      } catch (e) {
        // No se pudo entregar → sigue siendo FAILED; el reembolso (paso1)
        // resuelve su cargo y el borrado lo conservará hasta la próxima.
        logger.error("Cleanup: materialización pendiente fallida", { jobId: job.id, error: e instanceof Error ? e.message : String(e) })
      }
    }

    // ── 1) reembolsos pendientes de FAILED antiguos (antes de decidir) ──
    const failedOld = await db.analysisJob.findMany({
      where: { status: "FAILED", createdAt: { lt: cutoff } },
      select: { id: true, userId: true, status: true, quotaRefundedAt: true, analysisId: true, result: true },
      take: TAKE,
    })
    for (const job of failedOld) {
      if (!isRefundEligible(job)) continue // ya reembolsado (flag) o entregado → borrable
      try {
        const r = await refundJobUsage({ id: job.id, userId: job.userId })
        if (r.refunded || r.reason === "ya_entregado") stats.refunded++
        else {
          // F4: refunded:false NUNCA cuenta como éxito → job conservado
          stats.refundPending++
          logger.error("Cleanup: reembolso no confirmado, job conservado", { jobId: job.id, reason: r.reason })
        }
      } catch (e) {
        stats.refundPending++
        logger.error("Cleanup: reembolso fallido, job conservado", { jobId: job.id, error: e instanceof Error ? e.message : String(e) })
      }
    }

    // ── 2) PENDING abandonados >7d → terminal + resolver su cargo ──
    const abandoned = await db.analysisJob.findMany({
      where: { status: "PENDING", createdAt: { lt: cutoff } },
      select: { id: true, userId: true, status: true, body: true, quotaRefundedAt: true, analysisId: true, result: true },
      take: TAKE,
    })
    for (const job of abandoned) {
      if (job.result && !job.analysisId) {
        // Con resultado persistido: entregarlo en vez de cerrarlo (paso0-style).
        // N1: se transmite el body ORIGINAL del job (clientId/concerns) — nunca
        // un body nulo sustituto; los jobs legados con body null siguen OK.
        try {
          await analysisQueue.materializeFromJob({ id: job.id, userId: job.userId, body: job.body, result: job.result })
          stats.materialized++
          continue
        } catch (e) {
          logger.error("Cleanup: materialización de PENDING fallida", { jobId: job.id, error: e instanceof Error ? e.message : String(e) })
        }
      }
      const t = await db.analysisJob.updateMany({
        where: { id: job.id, status: "PENDING" }, // condicional: otro proceso pudo reclamarlo
        data: {
          status: "FAILED",
          error: "CLEANUP_ABANDONED: PENDING más de 7 días sin ser reclamado; cerrado y cuota resuelta",
          leaseUntil: null,
          aiStartedAt: null,
        },
      })
      if (t.count !== 1) continue // avanzó por otra vía → no tocar
      stats.abandoned++
      if (job.result && !job.analysisId) {
        // N2 — resultado pendiente de materializar: PRIORIDAD DE RECUPERACIÓN,
        // sin reembolso automático (el próximo cron reintentará entregarlo;
        // el job se conserva hasta entonces).
        logger.info("Cleanup: cargo en espera de materialización (sin reembolso)", { jobId: job.id })
        continue
      }
      try {
        const r = await refundJobUsage({ id: job.id, userId: job.userId })
        if (r.refunded || r.reason === "ya_entregado") stats.refunded++
        else {
          stats.refundPending++
          logger.error("Cleanup: cargo de PENDING abandonado sin resolver, job conservado", { jobId: job.id, reason: r.reason })
        }
      } catch (e) {
        stats.refundPending++
        logger.error("Cleanup: reembolso de PENDING fallido, job conservado", { jobId: job.id, error: e instanceof Error ? e.message : String(e) })
      }
    }

    // ── 3) borrado SEGURO (cuota resuelta + sin materialización pendiente) ──
    const deleted = await db.analysisJob.deleteMany({
      where: {
        createdAt: { lt: cutoff },
        AND: [
          {
            OR: [
              { status: "COMPLETED" },
              { status: "FAILED", quotaRefundedAt: { not: null } }, // reembolso confirmado
              { status: "FAILED", analysisId: { not: null } }, // entregado: nada que reembolsar
            ],
          },
          {
            // nunca borrar un resultado persistido que aún requiere materializar
            OR: [{ result: null }, { analysisId: { not: null } }],
          },
        ],
      },
    })
    stats.deleted = deleted.count

    logger.info("Analysis jobs cleanup completed", { ...stats, cutoff: cutoff.toISOString() })
    return NextResponse.json({ ...stats, retentionDays: RETENTION_DAYS })
  } catch (e) {
    logger.error("Analysis jobs cleanup failed", { error: e instanceof Error ? e.message : String(e) })
    return NextResponse.json({ error: "Error" }, { status: 500 })
  }
}
