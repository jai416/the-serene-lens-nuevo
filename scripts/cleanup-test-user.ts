/**
 * scripts/cleanup-test-user.ts
 * ---------------------------------------------------------------------------
 * Limpieza de usuarios de prueba (compras en sandbox de PayPal) y de TODAS sus
 * filas en la base de datos de producción (Supabase).
 *
 * Por qué existe: no hay base de datos local (`DATABASE_URL` apunta a Supabase),
 * así que una compra de prueba —aunque sea con dinero de sandbox— escribe filas
 * REALES en producción. Este script las elimina de forma verificable.
 *
 * Garantías:
 *   - Por defecto es DRY-RUN: solo imprime el plan (qué filas tocaría).
 *   - Solo borra con `--yes` explícito.
 *   - Nunca imprime credenciales: de la URL solo muestra el host.
 *   - Idempotente: si el usuario ya no existe, no falla.
 *
 * Uso:
 *   npx tsx scripts/cleanup-test-user.ts --list
 *   npx tsx scripts/cleanup-test-user.ts --email prueba@ejemplo.com
 *   npx tsx scripts/cleanup-test-user.ts --email prueba@ejemplo.com --yes
 *   npx tsx scripts/cleanup-test-user.ts --all-paypal-users --since 2026-12-01T00:00:00Z
 *
 * Nota de cascadas (ver prisma/schema.prisma):
 *   - Casi todo lo del usuario tiene `onDelete: Cascade` -> se borra solo.
 *   - `GiftPack.buyer` es OBLIGATORIO y SIN `onDelete` -> Prisma aplica
 *     `Restrict`: si el usuario compró un regalo, el borrado del usuario FALLARÍA.
 *     Por eso el script borra primero los GiftPack del usuario.
 *   - `BotLog.userId` y `TelegramReminder.userId` son columnas sueltas (sin
 *     relación Prisma): no hay FK, así que quedarían colgando -> se limpian.
 *   - `WebhookEvent` NO tiene userId: sus filas quedan huérfanas tras borrar el
 *     usuario -> se borran por `payload` contiene el orderId de PayPal.
 */

import "dotenv/config"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../src/generated/prisma/client"

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

type Args = {
  emails: string[]
  ids: string[]
  since: string | null
  allPaypalUsers: boolean
  list: boolean
  yes: boolean
  help: boolean
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    emails: [],
    ids: [],
    since: null,
    allPaypalUsers: false,
    list: false,
    yes: false,
    help: false
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    switch (arg) {
      case "--email":
      case "-e":
        args.emails.push(String(argv[++i] ?? ""))
        break
      case "--id":
        args.ids.push(String(argv[++i] ?? ""))
        break
      case "--since":
        args.since = String(argv[++i] ?? "")
        break
      case "--all-paypal-users":
        args.allPaypalUsers = true
        break
      case "--list":
        args.list = true
        break
      case "--yes":
      case "-y":
        args.yes = true
        break
      case "--help":
      case "-h":
        args.help = true
        break
      default:
        if (arg.startsWith("--")) {
          throw new Error(`Argumento desconocido: ${arg}`)
        }
    }
  }
  return args
}

function printHelp() {
  console.log(`
Limpieza de usuarios de prueba en la BD de producción (Supabase).

  npx tsx scripts/cleanup-test-user.ts --list
      Lista candidatos: usuarios con pagos PayPal o plan de pago.

  npx tsx scripts/cleanup-test-user.ts --email <correo>
      Plan (dry-run) de la limpieza de ese usuario.

  npx tsx scripts/cleanup-test-user.ts --email <correo> --yes
      Ejecuta la limpieza de verdad.

  Opciones:
    -e, --email <correo>    usuario a limpiar (repetible)
        --id <id>          id de usuario (repetible)
        --since <ISO>      solo usuarios con pagos PayPal creados desde esa fecha
        --all-paypal-users todos los usuarios con algún pago PayPal
        --list             listar candidatos
    -y, --yes              ejecutar (sin esto solo se informa)
`)
}

// ---------------------------------------------------------------------------
// BD
// ---------------------------------------------------------------------------

function dbHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return "(URL no parseable)"
  }
}

async function connect(): Promise<PrismaClient> {
  const url = process.env.DATABASE_URL
  if (!url) {
    throw new Error("DATABASE_URL no está definida. Ejecuta el script desde la raíz del repo (carga .env con dotenv).")
  }
  const pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 15000 })
  const adapter = new PrismaPg(pool)
  return new PrismaClient({ adapter })
}

// ---------------------------------------------------------------------------
// Lógica
// ---------------------------------------------------------------------------

type UserTarget = {
  id: string
  email: string
  name: string | null
  plan: string
  createdAt: Date
  orderIds: string[]
}

async function collectTargets(db: PrismaClient, args: Args): Promise<UserTarget[]> {
  const found = new Map<string, UserTarget>()

  const add = (u: { id: string; email: string; name: string | null; plan: string; createdAt: Date }) => {
    if (!found.has(u.id)) {
      found.set(u.id, { ...u, orderIds: [] })
    }
    return found.get(u.id)!
  }

  const emails = args.emails.filter(Boolean).map((e) => e.toLowerCase())
  const ids = args.ids.filter(Boolean)

  if (emails.length > 0) {
    const users = await db.user.findMany({ where: { email: { in: emails, mode: "insensitive" } } })
    for (const u of users) add(u)
  }

  if (ids.length > 0) {
    const users = await db.user.findMany({ where: { id: { in: ids } } })
    for (const u of users) add(u)
  }

  if (args.allPaypalUsers) {
    const since = args.since ? new Date(args.since) : undefined
    const payments = await db.payment.findMany({
      where: { provider: "paypal", ...(since ? { createdAt: { gte: since } } : {}) },
      select: { userId: true, paypalOrderId: true }
    })
    const userIds = [...new Set(payments.map((p) => p.userId))]
    const users = await db.user.findMany({ where: { id: { in: userIds } } })
    for (const u of users) add(u)
    for (const p of payments) {
      const target = found.get(p.userId)
      if (target && p.paypalOrderId && !target.orderIds.includes(p.paypalOrderId)) {
        target.orderIds.push(p.paypalOrderId)
      }
    }
  }

  // Completa los orderIds de PayPal de los usuarios seleccionados
  for (const target of found.values()) {
    if (target.orderIds.length > 0) continue
    const payments = await db.payment.findMany({
      where: { userId: target.id, provider: "paypal" },
      select: { paypalOrderId: true }
    })
    target.orderIds = payments.map((p) => p.paypalOrderId).filter((v): v is string => !!v)
  }

  return [...found.values()]
}

async function countRows(db: PrismaClient, userId: string) {
  const [
    payments,
    subscriptions,
    purchasePacks,
    digitalPurchases,
    analysisJobs,
    skinAnalyses,
    usageTracking,
    notifications,
    sessions,
    accounts,
    auditLogs,
    transferPayments,
    skinDiary,
    giftPacks,
    botLogs,
    telegramReminders,
    serviceKeys,
    supportTickets,
    referralsOwned
  ] = await Promise.all([
    db.payment.count({ where: { userId } }),
    db.subscription.count({ where: { userId } }),
    db.purchasePack.count({ where: { userId } }),
    db.digitalProductPurchase.count({ where: { userId } }),
    db.analysisJob.count({ where: { userId } }),
    db.skinAnalysis.count({ where: { userId } }),
    db.usageTracking.count({ where: { userId } }),
    db.notification.count({ where: { userId } }),
    db.session.count({ where: { userId } }),
    db.account.count({ where: { userId } }),
    db.auditLog.count({ where: { userId } }),
    db.transferPayment.count({ where: { userId } }),
    db.skinDiary.count({ where: { userId } }),
    db.giftPack.count({ where: { buyerId: userId } }),
    db.botLog.count({ where: { userId } }),
    db.telegramReminder.count({ where: { userId } }),
    db.serviceKey.count({ where: { userId } }),
    db.supportTicket.count({ where: { userId } }),
    db.referral.count({ where: { referrerId: userId } })
  ])
  return {
    Payment: payments,
    Subscription: subscriptions,
    PurchasePack: purchasePacks,
    DigitalProductPurchase: digitalPurchases,
    AnalysisJob: analysisJobs,
    SkinAnalysis: skinAnalyses,
    UsageTracking: usageTracking,
    Notification: notifications,
    Session: sessions,
    Account: accounts,
    AuditLog: auditLogs,
    TransferPayment: transferPayments,
    SkinDiary: skinDiary,
    GiftPack: giftPacks,
    BotLog: botLogs,
    TelegramReminder: telegramReminders,
    ServiceKey: serviceKeys,
    SupportTicket: supportTickets,
    Referral: referralsOwned
  }
}

function printPlan(counts: Record<string, number>, orderIds: string[], webhookCount: number) {
  const rows = Object.entries(counts).filter(([, n]) => n > 0)
  console.log("  Filas que se eliminarían (por cascada al borrar el usuario):")
  if (rows.length === 0) console.log("    (ninguna)")
  for (const [table, n] of rows) console.log(`    ${table.padEnd(24)} ${n}`)
  console.log(`  GiftPack (Restrict, se borra antes): ${counts.GiftPack}`)
  console.log(`  BotLog / TelegramReminder (sin FK): ${counts.BotLog} / ${counts.TelegramReminder}`)
  console.log(`  WebhookEvent (huérfanos, por orderId): ${webhookCount}`)
  console.log(`  OrderIds PayPal del usuario: ${orderIds.length ? orderIds.join(", ") : "(ninguno)"}`)
}

async function cleanupUser(db: PrismaClient, target: UserTarget) {
  const counts = await countRows(db, target.id)

  // 1) WebhookEvent: sin userId -> borrar por payload que contiene el orderId
  let webhookDeleted = 0
  if (target.orderIds.length > 0) {
    for (const orderId of target.orderIds) {
      const res = await db.webhookEvent.deleteMany({
        where: { provider: "paypal", payload: { contains: orderId } }
      })
      webhookDeleted += res.count
    }
  }

  // 2) GiftPack: Restrict en buyer -> borrarlo ANTES del usuario
  const giftDeleted = await db.giftPack.deleteMany({ where: { buyerId: target.id } })

  // 3) Columnas sueltas sin FK
  const botLogDeleted = await db.botLog.deleteMany({ where: { userId: target.id } })
  const telegramDeleted = await db.telegramReminder.deleteMany({ where: { userId: target.id } })

  // 4) El usuario: el resto lo arrastra la cascada
  await db.user.delete({ where: { id: target.id } })

  return {
    counts,
    webhookDeleted,
    giftDeleted: giftDeleted.count,
    botLogDeleted: botLogDeleted.count,
    telegramDeleted: telegramDeleted.count
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    printHelp()
    return
  }

  const db = await connect()
  const host = dbHost(process.env.DATABASE_URL ?? "")
  console.log(`\nBase de datos objetivo: ${host}\n`)

  try {
    if (args.list) {
      const users = await db.user.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          plan: true,
          createdAt: true,
          _count: { select: { payments: true, subscriptions: true } }
        },
        orderBy: { createdAt: "desc" },
        take: 50
      })
      console.log("Usuarios (últimos 50 por creación):")
      for (const u of users) {
        console.log(
          `  ${u.email.padEnd(34)} plan=${u.plan.padEnd(14)} pagos=${u._count.payments} suscripciones=${u._count.subscriptions} creado=${u.createdAt.toISOString().slice(0, 10)}`
        )
      }
      const paypalPayments = await db.payment.count({ where: { provider: "paypal" } })
      const completed = await db.payment.count({ where: { provider: "paypal", status: "completed" } })
      console.log(`\nPagos PayPal totales: ${paypalPayments} · completados: ${completed}`)
      return
    }

    if (args.emails.length === 0 && args.ids.length === 0 && !args.allPaypalUsers) {
      printHelp()
      throw new Error("Indica al menos un objetivo: --email, --id o --all-paypal-users")
    }

    const targets = await collectTargets(db, args)
    if (targets.length === 0) {
      console.log("No se encontró ningún usuario que coincida. No se hizo nada.")
      return
    }

    console.log(`Usuarios objetivo: ${targets.length}\n`)
    for (const target of targets) {
      const counts = await countRows(db, target.id)
      const webhookCount = target.orderIds.length
        ? await db.webhookEvent.count({
            where: { provider: "paypal", OR: target.orderIds.map((id) => ({ payload: { contains: id } })) }
          })
        : 0
      console.log(
        `— ${target.email} (${target.id}) plan=${target.plan} creado=${target.createdAt.toISOString().slice(0, 10)}`
      )
      printPlan(counts, target.orderIds, webhookCount)
      console.log("")
    }

    if (!args.yes) {
      console.log("MODO PLAN (dry-run). No se borró nada. Añade --yes para ejecutar.\n")
      return
    }

    console.log("EJECUTANDO limpieza...\n")
    for (const target of targets) {
      const result = await cleanupUser(db, target)
      const after = await countRows(db, target.id)
      const leftover = Object.entries(after).filter(([, n]) => n > 0)
      console.log(`✓ ${target.email} eliminado`)
      console.log(
        `    GiftPack: ${result.giftDeleted} · WebhookEvent: ${result.webhookDeleted} · BotLog: ${result.botLogDeleted} · TelegramReminder: ${result.telegramDeleted}`
      )
      console.log(
        `    Filas residuales del usuario: ${leftover.length === 0 ? "ninguna ✓" : leftover.map(([t, n]) => `${t}=${n}`).join(", ")}`
      )
    }
    console.log("\nLimpieza completada.\n")
  } finally {
    await db.$disconnect()
  }
}

main().catch((err: unknown) => {
  console.error("\nERROR:", err instanceof Error ? err.message : String(err))
  process.exit(1)
})
