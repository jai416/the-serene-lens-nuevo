import type { Metadata } from "next"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || ""

/**
 * Metadata propia de /pricing.
 *
 * Antes esta página heredaba el title/description global del layout, por lo
 * que Google veía /pricing con exactamente las mismas cadenas que la home
 * (duplicado en una página comercial). Aquí se declara un title y una
 * description específicos, sin repetir la marca porque el layout ya aplica
 * la plantilla "%s | The Serene Lens".
 */
export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return children
}

export const metadata: Metadata = {
  title: "Planes y precios",
  description:
    "Planes de The Serene Lens: análisis ilimitados desde 7,99 USD al mes, planes anuales para uso profesional y packs de análisis desde 1,99 USD. Pago con PayPal.",
  alternates: {
    canonical: `${APP_URL}/pricing`,
  },
  openGraph: {
    title: "Planes y precios | The Serene Lens",
    description:
      "Análisis ilimitados desde 7,99 USD al mes, packs desde 1,99 USD y planes anuales para profesionales.",
    url: `${APP_URL}/pricing`,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Planes y precios | The Serene Lens",
    description:
      "Análisis ilimitados desde 7,99 USD al mes, packs desde 1,99 USD y planes anuales para profesionales.",
  },
}
