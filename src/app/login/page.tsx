import { LoginForm } from "@/components/login-form"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || ""

/**
 * Página de login/registro (server component).
 *
 * Antes era un componente client que llamaba `useSearchParams()`, así que el
 * servidor servía el fallback del `<Suspense>`: 0 `<form>`/`<input>` en el HTML
 * (el formulario no aparecía hasta que corría el JS del cliente, hasta 27 s en
 * el E2E) y título/canonical genéricos. Ahora el page extrae los parámetros en
 * el servidor (Next 15+: `searchParams` es una Promise) y el formulario cliente
 * recibe todo por props ⇒ el shell y el formulario se prerenderizan en SSR.
 */
export const metadata = {
  title: "Iniciar sesión | The Serene Lens",
  description: "Accede a tus análisis de piel y rutinas personalizadas, o crea tu cuenta gratis en The Serene Lens.",
  alternates: {
    canonical: `${APP_URL}/login`
  }
}

type LoginSearchParams = {
  mode?: string
  callbackUrl?: string
  error?: string
  ref?: string
  from?: string
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<LoginSearchParams> }) {
  const sp = await searchParams

  // Sólo rutas internas: callbackUrl externo o protocol-relative vuelve a /dashboard
  const rawCallback = sp.callbackUrl || "/dashboard"
  const callbackUrl = rawCallback.startsWith("/") && !rawCallback.startsWith("//") ? rawCallback : "/dashboard"

  return (
    <LoginForm
      mode={sp.mode}
      callbackUrl={callbackUrl}
      errorParam={sp.error}
      referralCode={sp.ref}
      fromSource={sp.from}
    />
  )
}
