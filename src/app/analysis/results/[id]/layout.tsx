import type { Metadata } from "next"

/**
 * Los resultados de análisis son DATOS PERSONALES de la persona (fotos, tipo de
 * piel, evolve). No deben indexarse ni seguirse: se marca noindex/nofollow en
 * el layout para que la página herede la directriz aunque el documento
 * principal lo sobreescriba.
 */
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true
  }
}

export default function AnalysisResultsLayout({ children }: { children: React.ReactNode }) {
  return children
}
