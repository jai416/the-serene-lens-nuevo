import type { Metadata } from "next"
import { Inter, Noto_Serif } from "next/font/google"
import "./globals.css"
import { Toaster } from "sonner"
import Script from "next/script"

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter"
})

// Serif editorial real (antes `--font-serif` caia a Georgia/Times porque la
// variable no existia: los titulos de marca no usaban la tipografia del sistema).
const notoSerif = Noto_Serif({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-noto-serif"
})
import { AuthProvider } from "@/components/auth-provider"
import { QueryProvider } from "@/components/query-provider"
import { ThemeProvider } from "@/components/theme-provider"
import { Sidebar } from "@/components/layout/sidebar"
import { TopHeader } from "@/components/layout/top-header"
import { MobileNav } from "@/components/layout/mobile-nav"
import { ClientInit } from "@/components/client-init"
import { FeedbackButton } from "@/components/feedback-button"
import { ClarityAnalytics } from "@/components/clarity-analytics"
import { GoogleAnalytics } from "@/components/google-analytics"
import { FeatureFlagProvider } from "@/components/feature-flag-provider"
import { LocaleProvider } from "@/lib/locale/locale-context"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || ""

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: {
    template: "%s | The Serene Lens",
    default: "The Serene Lens | Observación Cosmética de tu Piel"
  },
  icons: {
    icon: [
      { url: "/logo.webp", type: "image/webp" },
      { url: "/favicon.ico", sizes: "32x32" }
    ],
    apple: "/icons/icon-152.png"
  },
  manifest: "/manifest.json",
  description:
    "Descubre las características visibles de tu piel con observaciones cosméticas personalizadas y recomendaciones educativas.",
  alternates: {
    canonical: APP_URL
  },
  openGraph: {
    title: "The Serene Lens | Observación Cosmética de tu Piel",
    description: "Descubre tu piel y construye una rutina personalizada.",
    url: APP_URL,
    siteName: "The Serene Lens",
    locale: "es_ES",
    type: "website",
    images: [
      {
        url: "/images/banner-social.jpg",
        width: 1344,
        height: 768,
        alt: "The Serene Lens — Observación Cosmética de tu Piel"
      }
    ]
  },
  twitter: {
    card: "summary_large_image",
    title: "The Serene Lens | Observación Cosmética",
    description: "Descubre las características visibles de tu piel con observaciones personalizadas.",
    images: ["/images/banner-social.jpg"]
  },
  robots: {
    index: true,
    follow: true
  }
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning className={`${inter.variable} ${notoSerif.variable}`}>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="google-site-verification" content="FyNhwOqJ_JWdfoU_RZPYAqSNuHeuCXUgjmwDqT1cGXw" />
        <link rel="preconnect" href="https://api.groq.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://api.groq.com" />
        <link rel="preconnect" href="https://generativelanguage.googleapis.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://generativelanguage.googleapis.com" />
        <link rel="preconnect" href="https://api-m.paypal.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://api-m.paypal.com" />
        <link rel="preconnect" href="https://app.posthog.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://app.posthog.com" />
        {process.env.NODE_ENV === "production" && (
          <Script
            id="service-worker"
            strategy="lazyOnload"
            dangerouslySetInnerHTML={{
              __html: `
                if ("serviceWorker" in navigator) {
                  window.addEventListener("load", () => {
                    navigator.serviceWorker.register("/sw.js")
                  })
                }
              `
            }}
          />
        )}
      </head>
      <body className="min-h-screen antialiased bg-[var(--surface)]">
        <ThemeProvider>
          <QueryProvider>
            <AuthProvider>
              <LocaleProvider>
                <FeatureFlagProvider>
                  <Sidebar />
                  <main id="main-content" className="lg:ml-[280px] min-h-screen pb-20 lg:pb-0 bg-[var(--background)]">
                    <TopHeader />
                    {children}
                  </main>
                  <MobileNav />
                  <Toaster
                    position="top-center"
                    toastOptions={{
                      className:
                        "!bg-white !border-[#E8E8E8] !rounded-2xl !shadow-[0_4px_12px_rgba(0,0,0,0.08)] !text-[#1A1A1A]",
                      duration: 4000,
                      style: {
                        borderLeft: "4px solid #88B078"
                      }
                    }}
                  />
                  <ClientInit />
                  <GoogleAnalytics />
                  <ClarityAnalytics />
                  <FeedbackButton />
                </FeatureFlagProvider>
              </LocaleProvider>
            </AuthProvider>
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
