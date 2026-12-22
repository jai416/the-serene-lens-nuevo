export const FALLBACK_CUP_RATE = Number(process.env.NEXT_PUBLIC_CUP_FALLBACK) || 500

export const PACK_EXPIRY_DAYS = 30

/**
 * Plan base sin el sufijo _ANNUAL.
 *
 * IMPORTANTE: comparar planes por string exacto ("ESTHETICIAN") deja fuera a
 * quien compró la versión anual ("ESTHETICIAN_ANNUAL") y le bloquea el panel
 * entero. Todo gating de features debe usar estas funciones.
 */
export function basePlan(plan?: string | null): string {
  if (!plan) return "FREE"
  return plan.endsWith("_ANNUAL") ? plan.slice(0, -"_ANNUAL".length) : plan
}

/** Acceso al panel de esteticista (mensual o anual). */
export function isEstheticianPlan(plan?: string | null): boolean {
  return basePlan(plan) === "ESTHETICIAN"
}

/** Acceso a funciones PRO / PRO+ / Esteticista (informes PDF, rutina dinámica...). */
export function hasProAccess(plan?: string | null): boolean {
  const b = basePlan(plan)
  return b === "PRO" || b === "PRO_PLUS" || b === "ESTHETICIAN"
}

/** Acceso a funciones PRO+ (mensual o anual). */
export function hasProPlusAccess(plan?: string | null): boolean {
  return basePlan(plan) === "PRO_PLUS"
}

function toCUP(usd: number): number {
  return Math.round(usd * FALLBACK_CUP_RATE)
}

export interface PlanDef {
  id: string
  name: string
  priceUSD: number
  priceCUP: number
  period: string
  analysesPerMonth: number
  features: string[]
  popular: boolean
  annual?: boolean
  monthlyPrice?: number
}

export interface PackDef {
  id: string
  name: string
  priceUSD: number
  priceCUP: number
  analyses: number
  features: string[]
  popular: boolean
}

/**
 * Ítem 5 (publicidad engañosa): el ahorro de un plan anual se CALCULA frente a
 * su equivalente mensual. Antes el badge decía "AHORRA 16%" a todos los
 * anuales, pero Pro+ Anual llegó a costar MÁS que el mes ($199.99 vs
 * $14.99 x 12 = $179.88) ⇒ se mostraba un ahorro inexistente; hoy es $149.99.
 * Devuelve 0 cuando no hay ahorro (el badge no se pinta).
 */
export function annualSavingsPercent(annualPlan: PlanDef): number {
  const baseId = annualPlan.id.replace(/_ANNUAL$/, "")
  const monthly = PLANS.find((p) => p.id === baseId)
  if (!monthly || monthly.priceUSD <= 0 || annualPlan.priceUSD <= 0) return 0
  const yearlyAtMonthlyPrice = monthly.priceUSD * 12
  if (yearlyAtMonthlyPrice <= 0) return 0
  const pct = Math.round(((yearlyAtMonthlyPrice - annualPlan.priceUSD) / yearlyAtMonthlyPrice) * 100)
  return pct > 0 ? pct : 0
}

export const PLANS: PlanDef[] = [
  {
    id: "FREE",
    name: "Essential",
    priceUSD: 0,
    priceCUP: 0,
    period: "para siempre",
    analysesPerMonth: 3,
    features: ["3 análisis de piel con IA", "Rutina personalizada", "Blog y guías educativas"],
    popular: false
  },
  {
    id: "PREMIUM",
    name: "Premium",
    priceUSD: 7.99,
    priceCUP: toCUP(7.99),
    period: "por mes",
    analysesPerMonth: -1,
    features: [
      "Análisis ilimitados",
      "Historial completo",
      "Comparación de evolución",
      "Seguimiento avanzado",
      "Escaneos adicionales"
    ],
    popular: true
  },
  {
    id: "PREMIUM_ANNUAL",
    name: "Premium Anual",
    priceUSD: 79.99,
    priceCUP: toCUP(79.99),
    period: "por año",
    analysesPerMonth: -1,
    features: [
      "Análisis ilimitados",
      "Historial completo",
      "Comparación de evolución",
      "Seguimiento avanzado",
      "Escaneos adicionales",
      "Ahorras $15.89 vs. mensual"
    ],
    popular: false,
    annual: true,
    monthlyPrice: 6.67
  },
  {
    id: "PRO",
    name: "Pro",
    priceUSD: 9.99,
    priceCUP: toCUP(9.99),
    period: "por mes",
    analysesPerMonth: -1,
    features: [
      "Todo Premium",
      "Procesamiento prioritario",
      "Acceso temprano a nuevas funciones",
      "Herramientas avanzadas",
      "Soporte prioritario"
    ],
    popular: false
  },
  {
    id: "PRO_ANNUAL",
    name: "Pro Anual",
    priceUSD: 99.99,
    priceCUP: toCUP(99.99),
    period: "por año",
    analysesPerMonth: -1,
    features: [
      "Todo Premium",
      "Procesamiento prioritario",
      "Acceso temprano a nuevas funciones",
      "Herramientas avanzadas",
      "Soporte prioritario",
      "Ahorras $19.89 vs. mensual"
    ],
    popular: false,
    annual: true,
    monthlyPrice: 8.33
  },
  {
    id: "PRO_PLUS",
    name: "Pro+",
    priceUSD: 14.99,
    priceCUP: toCUP(14.99),
    period: "por mes",
    analysesPerMonth: -1,
    features: [
      "Todo Pro",
      "Comparativa mensual automática",
      "Rutina dinámica semanal",
      "Informe PDF descargable",
      "Soporte prioritario (1 hora)"
    ],
    popular: false
  },
  {
    id: "ESTHETICIAN",
    name: "Esteticista",
    priceUSD: 49.99,
    priceCUP: toCUP(49.99),
    period: "por mes",
    analysesPerMonth: -1,
    features: [
      "Todo Pro+",
      "Hasta 200 clientes",
      "Panel de gestión de clientes",
      "Informes PDF con tu marca",
      "Comparativas entre clientes",
      "Exportar datos (CSV)",
      "Soporte dedicado (24h)",
      "Capacitación para tu equipo"
    ],
    popular: false
  },
  {
    id: "PRO_PLUS_ANNUAL",
    name: "Pro+ Anual",
    // 149.99 < 12 × 14.99 = 179.88: el año ahora SÍ es más barato que el mes
    // (antes 199.99 salía MÁS caro con rótulo "Ahorras" falso).
    priceUSD: 149.99,
    priceCUP: toCUP(149.99),
    period: "por año",
    analysesPerMonth: -1,
    features: [
      "Todo Pro+",
      "Comparativa mensual automática",
      "Rutina dinámica semanal",
      "Informe PDF descargable",
      "Soporte prioritario (1 hora)",
      "Ahorras $29.89 vs. mensual"
    ],
    popular: false,
    annual: true,
    monthlyPrice: 12.5
  },
  {
    id: "ESTHETICIAN_ANNUAL",
    name: "Esteticista Anual",
    priceUSD: 499.99,
    priceCUP: toCUP(499.99),
    period: "por año",
    analysesPerMonth: -1,
    features: [
      "Todo Esteticista",
      "Hasta 200 clientes",
      "Panel de gestión de clientes",
      "Informes PDF con tu marca",
      "Comparativas entre clientes",
      "Exportar datos (CSV)",
      "Soporte dedicado (24h)",
      "Capacitación para tu equipo",
      "Ahorras vs. mensual"
    ],
    popular: false,
    annual: true,
    monthlyPrice: 41.67
  }
]

export const PACKS: PackDef[] = [
  {
    id: "BASIC",
    name: "Pack Básico",
    priceUSD: 1.99,
    priceCUP: toCUP(1.99),
    analyses: 3,
    features: ["3 análisis de piel", "Historial desbloqueado", "Válido por 30 días"],
    popular: false
  },
  {
    id: "POPULAR",
    name: "Pack Popular",
    priceUSD: 2.99,
    priceCUP: toCUP(2.99),
    analyses: 5,
    features: ["5 análisis de piel", "Historial desbloqueado", "Comparación de resultados", "Válido por 30 días"],
    popular: false
  },
  {
    id: "PACK_10",
    name: "Pack de 10",
    priceUSD: 5.99,
    priceCUP: toCUP(5.99),
    analyses: 10,
    features: ["10 análisis de piel", "Historial desbloqueado", "Comparación avanzada", "Válido por 30 días"],
    popular: true
  },
  {
    id: "ADVANCED",
    name: "Pack Avanzado",
    priceUSD: 7.99,
    priceCUP: toCUP(7.99),
    analyses: 15,
    features: [
      "15 análisis de piel",
      "Historial desbloqueado",
      "Comparación avanzada",
      "Acceso prioritario",
      "Válido por 30 días"
    ],
    popular: false
  },
  {
    id: "PACK_25",
    name: "Pack de 25",
    priceUSD: 11.99,
    priceCUP: toCUP(11.99),
    analyses: 25,
    features: [
      "25 análisis de piel",
      "Historial desbloqueado",
      "Comparación avanzada",
      "Acceso prioritario",
      "Válido por 30 días",
      "Mayor ahorro"
    ],
    popular: false
  }
]

export function getPlan(id: string): PlanDef | undefined {
  return PLANS.find((p) => p.id === id)
}

export function getPack(id: string): PackDef | undefined {
  return PACKS.find((p) => p.id === id)
}

export const PACK_ANALYSES: Record<string, number> = {
  BASIC: 3,
  POPULAR: 5,
  PACK_10: 10,
  ADVANCED: 15,
  PACK_25: 25
}

export { FALLBACK_CUP_RATE as CUP_RATE }
