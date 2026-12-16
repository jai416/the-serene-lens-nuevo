"use client"

import { useSession } from "next-auth/react"
import { usePathname } from "next/navigation"
import { NotificationBell } from "@/components/notifications/notification-bell"
import { LocaleSwitcher } from "@/components/locale-switcher"
import { useLocale } from "@/lib/locale/locale-context"
import { t } from "@/lib/locale/translations"
import { basePlan } from "@/lib/pricing"

const premiumPlans = new Set(["PREMIUM", "PRO", "PRO_PLUS", "ESTHETICIAN"])

/**
 * Rutas cuyo CONTENIDO está traducido con el catálogo (`t()`), es decir donde
 * cambiar ES/EN cambia de verdad lo que el usuario ve.
 *
 * El resto de páginas públicas (/, /pricing, /blog, /guides, /products…)
 * están escritas en español hardcodeado, así que allí el selector de idioma
 * no cambiaba nada: era una promesa falsa para el visitante.
 */
const I18N_ROUTE_PREFIXES = ["/dashboard", "/admin", "/community"]

function isI18nRoute(pathname: string): boolean {
  return I18N_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

export function TopHeader() {
  const { data: session } = useSession()
  const { locale } = useLocale()
  const pathname = usePathname()

  if (!session?.user) {
    // ── Invitado ────────────────────────────────────────────────────────────
    // El selector ES/EN solo se ofrece donde el idioma se aplica:
    //  · rutas de la app con contenido traducido (ver I18N_ROUTE_PREFIXES)
    //  · usuarios autenticados (sidebar, nav móvil y cabecera están traducidos)
    // En las páginas públicas, que están hardcodeadas en español, se oculta:
    // el invitado ya no ve un selector que no hacía nada.
    if (!isI18nRoute(pathname)) return null

    return (
      <header className="sticky top-0 z-30 flex items-center justify-end gap-3 px-6 py-3 bg-white/80 backdrop-blur-md border-b border-[#E8E8E8]">
        <LocaleSwitcher />
      </header>
    )
  }

  const isPremium = premiumPlans.has(basePlan(session.user.plan))

  return (
    <header className="sticky top-0 z-30 flex items-center justify-end gap-4 px-6 py-3 bg-white/80 backdrop-blur-md border-b border-[#E8E8E8]">
      <LocaleSwitcher />
      <NotificationBell />
      <div className="flex items-center gap-3 pl-4 border-l border-[#E8E8E8]">
        <div className="w-9 h-9 rounded-full bg-[#88B078] flex items-center justify-center text-sm font-semibold text-[#1A1A1A] shadow-sm">
          {session.user.name?.charAt(0)?.toUpperCase() || "U"}
        </div>
        <div className="hidden sm:block">
          <p className="text-sm font-medium text-[#1A1A1A]">{session.user.name || t("common.user", locale)}</p>
          {isPremium && <p className="text-xs font-medium text-[#4F7A3A]">{t("topHeader.premiumUser", locale)}</p>}
        </div>
      </div>
    </header>
  )
}
