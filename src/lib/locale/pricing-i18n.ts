import { t, type Locale, type TranslationKey } from "./translations"
import { PLANS } from "@/lib/pricing"

/**
 * Envoltorio i18n para los nombres, features y períodos de planes/packs.
 *
 * `src/lib/pricing.ts` es la fuente única de verdad para PRECIOS y LÓGICA
 * (lo consumen también el bot de Telegram y los pagos, en español); la UI
 * pública NO muestra los strings de ahí, sino estas claves con paridad es/en.
 * Los precios NUNCA se traducen: salen de pricing.ts tal cual.
 */

const PLAN_NAME_KEYS: Record<string, TranslationKey> = {
  FREE: "plan.essential",
  PREMIUM: "plan.premium",
  PRO: "plan.pro",
  PRO_PLUS: "plan.proPlus",
  ESTHETICIAN: "plan.esthetician",
  PREMIUM_ANNUAL: "pricing.plan.premiumAnnual",
  PRO_ANNUAL: "pricing.plan.proAnnual",
  PRO_PLUS_ANNUAL: "pricing.plan.proPlusAnnual",
  ESTHETICIAN_ANNUAL: "pricing.plan.estheticianAnnual"
}

const PLAN_FEATURE_KEYS: Record<string, TranslationKey[]> = {
  FREE: ["pricing.feat.free.aiAnalyses", "pricing.feat.free.routine", "pricing.feat.free.blog"],
  PREMIUM: [
    "pricing.feat.premium.unlimited",
    "pricing.feat.premium.history",
    "pricing.feat.premium.comparison",
    "pricing.feat.premium.tracking",
    "pricing.feat.premium.scans"
  ],
  PREMIUM_ANNUAL: [
    "pricing.feat.premium.unlimited",
    "pricing.feat.premium.history",
    "pricing.feat.premium.comparison",
    "pricing.feat.premium.tracking",
    "pricing.feat.premium.scans",
    "pricing.feat.saveVs"
  ],
  PRO: [
    "pricing.feat.pro.allPremium",
    "pricing.feat.pro.priority",
    "pricing.feat.pro.earlyAccess",
    "pricing.feat.pro.tools",
    "pricing.feat.pro.support"
  ],
  PRO_ANNUAL: [
    "pricing.feat.pro.allPremium",
    "pricing.feat.pro.priority",
    "pricing.feat.pro.earlyAccess",
    "pricing.feat.pro.tools",
    "pricing.feat.pro.support",
    "pricing.feat.saveVs"
  ],
  PRO_PLUS: [
    "pricing.feat.proPlus.allPro",
    "pricing.feat.proPlus.monthlyComparison",
    "pricing.feat.proPlus.dynamicRoutine",
    "pricing.feat.proPlus.pdfReport",
    "pricing.feat.proPlus.support1h"
  ],
  PRO_PLUS_ANNUAL: [
    "pricing.feat.proPlus.allPro",
    "pricing.feat.proPlus.monthlyComparison",
    "pricing.feat.proPlus.dynamicRoutine",
    "pricing.feat.proPlus.pdfReport",
    "pricing.feat.proPlus.support1h",
    "pricing.feat.saveVs"
  ],
  ESTHETICIAN: [
    "pricing.feat.esthetician.allProPlus",
    "pricing.feat.esthetician.clients",
    "pricing.feat.esthetician.panel",
    "pricing.feat.esthetician.brandedPdf",
    "pricing.feat.esthetician.comparisons",
    "pricing.feat.esthetician.export",
    "pricing.feat.esthetician.support24h",
    "pricing.feat.esthetician.training"
  ],
  ESTHETICIAN_ANNUAL: [
    "pricing.feat.esthetician.allProPlus",
    "pricing.feat.esthetician.clients",
    "pricing.feat.esthetician.panel",
    "pricing.feat.esthetician.brandedPdf",
    "pricing.feat.esthetician.comparisons",
    "pricing.feat.esthetician.export",
    "pricing.feat.esthetician.support24h",
    "pricing.feat.esthetician.training",
    "pricing.feat.saveVsGeneric"
  ]
}

const PACK_NAME_KEYS: Record<string, TranslationKey> = {
  BASIC: "pricing.pack.basic",
  POPULAR: "pricing.pack.popular",
  PACK_10: "pricing.pack.pack10",
  ADVANCED: "pricing.pack.advanced",
  PACK_25: "pricing.pack.pack25"
}

const PACK_FEATURE_KEYS: Record<string, TranslationKey[]> = {
  BASIC: ["pricing.packFeat.analyses", "pricing.packFeat.history", "pricing.packFeat.valid30"],
  POPULAR: [
    "pricing.packFeat.analyses",
    "pricing.packFeat.history",
    "pricing.packFeat.comparison",
    "pricing.packFeat.valid30"
  ],
  PACK_10: [
    "pricing.packFeat.analyses",
    "pricing.packFeat.history",
    "pricing.packFeat.comparisonAdvanced",
    "pricing.packFeat.valid30"
  ],
  ADVANCED: [
    "pricing.packFeat.analyses",
    "pricing.packFeat.history",
    "pricing.packFeat.comparisonAdvanced",
    "pricing.packFeat.priorityAccess",
    "pricing.packFeat.valid30"
  ],
  PACK_25: [
    "pricing.packFeat.analyses",
    "pricing.packFeat.history",
    "pricing.packFeat.comparisonAdvanced",
    "pricing.packFeat.priorityAccess",
    "pricing.packFeat.valid30",
    "pricing.packFeat.bestValue"
  ]
}

/** Sustituye {vars} en una traducción (t() no interpola). */
export function tf(key: TranslationKey, locale: Locale, vars: Record<string, string | number> = {}): string {
  let out = t(key, locale)
  for (const [k, v] of Object.entries(vars)) out = out.replace(new RegExp(`\\{${k}\\}`, "g"), String(v))
  return out
}

export function planName(planId: string, locale: Locale): string {
  const key = PLAN_NAME_KEYS[planId]
  return key ? t(key, locale) : planId
}

/** Importe ahorrado "vs. mensual" de un plan anual, en USD ("$15.89"). */
export function saveAmountFor(plan: { id: string; priceUSD: number }): string {
  if (!plan.id.endsWith("_ANNUAL")) return ""
  const baseId = plan.id.replace(/_ANNUAL$/, "")
  const monthly = PLANS.find((p) => p.id === baseId)
  if (!monthly || monthly.priceUSD <= 0) return ""
  const saved = monthly.priceUSD * 12 - plan.priceUSD
  return saved > 0 ? `$${saved.toFixed(2)}` : ""
}

/** Features traducidas del plan; "Ahorras $X vs. mensual" se interpola aquí. */
export function planFeatures(
  plan: { id: string; priceUSD: number; monthlyPrice?: number },
  locale: Locale
): string[] {
  const keys = PLAN_FEATURE_KEYS[plan.id] || []
  const saving = saveAmountFor(plan)
  return keys.map((key) =>
    key === "pricing.feat.saveVs" ? tf(key, locale, { amount: saving }) : t(key, locale)
  )
}

export function packName(packId: string, locale: Locale): string {
  const key = PACK_NAME_KEYS[packId]
  return key ? t(key, locale) : packId
}

export function packFeatures(pack: { id: string; analyses: number }, locale: Locale): string[] {
  const keys = PACK_FEATURE_KEYS[pack.id] || []
  return keys.map((key) => tf(key, locale, { n: pack.analyses }))
}

/** "month" | "year" | "forever" para el período de un plan, ya traducido. */
export function planPeriodSuffix(planId: string, locale: Locale): string {
  if (planId.endsWith("_ANNUAL")) return t("pricing.period.year", locale)
  if (planId === "FREE") return t("pricing.period.forever", locale)
  return t("pricing.period.month", locale)
}
