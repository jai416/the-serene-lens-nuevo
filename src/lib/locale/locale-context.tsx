"use client"

import { createContext, useContext, useState, useCallback, useEffect } from "react"
import type { Locale } from "./translations"
import { getBrowserLocale } from "./translations"

interface LocaleContextType {
  locale: Locale
  setLocale: (locale: Locale) => void
}

const LocaleContext = createContext<LocaleContextType>({
  locale: "es",
  setLocale: () => {}
})

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("es")

  useEffect(() => {
    const stored = localStorage.getItem("locale") as Locale | null
    const next: Locale = stored === "en" || stored === "es" ? stored : getBrowserLocale()
    setLocaleState(next)
    // El <html> arranca con lang="es" en el servidor: si el visitante ya tenia
    // "en" guardado, el atributo se queda desincronizado hasta que cambie el
    // idioma a mano. Se alinea al montar (y elasi el SEO de la pagina).
    document.documentElement.lang = next
  }, [])

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l)
    localStorage.setItem("locale", l)
    document.documentElement.lang = l
  }, [])

  return <LocaleContext.Provider value={{ locale, setLocale }}>{children}</LocaleContext.Provider>
}

export function useLocale(): LocaleContextType {
  return useContext(LocaleContext)
}
