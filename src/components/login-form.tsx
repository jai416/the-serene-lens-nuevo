"use client"

import { useState } from "react"
import { signIn } from "next-auth/react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Mail, Lock, Eye, EyeOff, LogIn, UserPlus, ArrowLeft, AlertCircle } from "lucide-react"
import Image from "next/image"
import Link from "next/link"
import { toast } from "sonner"
import { SocialLoginButtons } from "@/components/social-login-buttons"
import { logger } from "@/lib/logger"
import { apiFetch } from "@/lib/csrf-client"
import { TurnstileWidget } from "@/components/turnstile-widget"
import { trackSignupFromGuest, trackSignupFromSource } from "@/lib/tracking"
import { t, type TranslationKey } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

/** Errores de next-auth mapeados a claves de traducción (paridad es/en). */
const errorKeys: Record<string, TranslationKey> = {
  CredentialsSignin: "login.error.CredentialsSignin",
  OAuthAccountNotLinked: "login.error.OAuthAccountNotLinked",
  OAuthSignin: "login.error.OAuthSignin",
  OAuthCallback: "login.error.OAuthCallback",
  AccessDenied: "login.error.AccessDenied",
  default: "login.error.default"
}

/** Props que el page (server) extrae de la URL para que el form pueda SSR. */
export interface LoginFormProps {
  mode?: string
  callbackUrl?: string
  errorParam?: string
  /** Código de referido de esteticista (query `ref`). */
  referralCode?: string
  /** Origen del embudo (query `from`). */
  fromSource?: string
}

export function LoginForm({
  mode = "",
  callbackUrl: rawCallback = "/dashboard",
  errorParam = "",
  referralCode = "",
  fromSource = ""
}: LoginFormProps) {
  const router = useRouter()
  const { locale } = useLocale()
  const T = (key: TranslationKey) => t(key, locale)
  const callbackUrl = rawCallback.startsWith("/") && !rawCallback.startsWith("//") ? rawCallback : "/dashboard"

  const [isRegister, setIsRegister] = useState(mode === "register")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(errorParam ? t(errorKeys[errorParam] || errorKeys.default, locale) : "")
  const [form, setForm] = useState({
    email: "",
    password: "",
    name: "",
    // El QR de referido y el kit de marketing enlazan a /register?ref=CODIGO:
    // se prellena para no perder la atribución del referido
    estheticianCode: referralCode || ""
  })

  // GDPR: consentimiento explícito para el tratamiento de datos biométricos
  // (fotos del rostro). Sin marcarlo, el registro se rechaza (validación
  // también en el servidor, no sólo en el cliente).
  const [biometricConsent, setBiometricConsent] = useState(false)
  // Anti-abuso (Cloudflare Turnstile): el widget sólo se monta si la clave
  // pública está configurada; sin ella el flujo de registro es el de siempre.
  const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || ""
  const [turnstileToken, setTurnstileToken] = useState("")

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError("")

    try {
      if (isRegister) {
        // Embudo: si venía de un análisis como invitado, deja constancia
        try {
          if (localStorage.getItem("tsl_guest_analysis_done")) {
            trackSignupFromGuest()
            localStorage.removeItem("tsl_guest_analysis_done")
          }
          if (fromSource) trackSignupFromSource(fromSource)
        } catch {}
        const payload: Record<string, string | boolean> = {
          email: form.email,
          password: form.password,
          // GDPR: consentimiento explícito para analizar la piel.
          biometricConsent
        }
        if (form.name) payload.name = form.name
        if (form.estheticianCode) payload.estheticianCode = form.estheticianCode.trim()
        if (TURNSTILE_SITE_KEY) payload.turnstileToken = turnstileToken

        const res = await apiFetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        })
        const data = await res.json()
        if (!res.ok) {
          setError(data.error?.message || data.error || T("login.error.register"))
          return
        }
        const signInResult = await signIn("credentials", {
          email: form.email,
          password: form.password,
          redirect: false
        })
        if (signInResult?.error) {
          toast.success(T("login.success.created"))
          setIsRegister(false)
          return
        }
        toast.success(T("login.success.createdOk"))
        // Respeta el callbackUrl: el invitado que venía de /analysis no
        // debe perder su destino (y su resultado) al crear la cuenta.
        router.push(callbackUrl === "/dashboard" ? "/dashboard?welcome=1" : callbackUrl)
        return
      }

      const result = await signIn("credentials", {
        email: form.email,
        password: form.password,
        redirect: false
      })

      if (result?.error) {
        setError(t(errorKeys[result.error] || "login.error.CredentialsSignin", locale))
        return
      }

      if (!result?.ok) {
        setError(T("login.error.signin"))
        return
      }

      toast.success(T("login.success.signedIn"))
      router.push(callbackUrl)
    } catch (err) {
      logger.error("Login error:", { error: err })
      setError(T("login.error.connection"))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12 bg-[#F8F9FA]">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="w-14 h-14 rounded-2xl bg-[#88B078] flex items-center justify-center mx-auto mb-4 overflow-hidden">
            <Image
              src="/logo.webp"
              alt="The Serene Lens"
              width={56}
              height={56}
              className="w-full h-full object-cover"
            />
          </div>
          <Badge variant="mint" className="mb-4 rounded-full px-4 py-1.5 border-0">
            {isRegister ? <UserPlus className="w-3.5 h-3.5 mr-2" /> : <LogIn className="w-3.5 h-3.5 mr-2" />}
            {isRegister ? T("login.badge.register") : T("login.badge.signin")}
          </Badge>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#1A1A1A]">
            {isRegister ? T("login.titleRegisterPrefix") : T("login.titleSigninPrefix")}
            The Serene Lens
          </h1>
          <p className="text-[#666666] mt-2 text-sm">
            {isRegister
              ? T("login.subtitleRegister")
              : T("login.subtitleSignin")}
          </p>
        </div>

        <Card>
          <CardContent className="p-8">
            {error && (
              <div
                id="login-error"
                role="alert"
                className="flex items-center gap-2 bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 mb-4 text-sm text-[#E07070]"
              >
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {isRegister && (
                <div>
                  <label htmlFor="name" className="block text-sm font-medium mb-1.5 text-[#1A1A1A]">
                    {T("profile.name")}
                  </label>
                  <div className="relative">
                    <UserPlus
                      aria-hidden="true"
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6B6B]"
                    />
                    <input
                      id="name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full bg-white border border-[#E8E8E8] rounded-xl px-10 py-2.5 text-sm focus:outline-none focus:border-[#88B078] focus:ring-1 focus:ring-[#88B078] transition-colors placeholder:text-[#6B6B6B] text-[#1A1A1A]"
                      placeholder={T("profile.namePlaceholder")}
                      aria-label={T("login.nameAria")}
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="email" className="block text-sm font-medium mb-1.5 text-[#1A1A1A]">
                  Email
                </label>
                <div className="relative">
                  <Mail
                    aria-hidden="true"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6B6B]"
                  />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete={isRegister ? "email" : "username"}
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full bg-white border border-[#E8E8E8] rounded-xl px-10 py-2.5 text-sm focus:outline-none focus:border-[#88B078] focus:ring-1 focus:ring-[#88B078] transition-colors placeholder:text-[#6B6B6B] text-[#1A1A1A]"
                    placeholder="tu@email.com"
                    aria-label={T("profile.email")}
                    aria-describedby={error ? "login-error" : undefined}
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium mb-1.5 text-[#1A1A1A]">
                  {T("login.password")}
                </label>
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6B6B]"
                  />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={isRegister ? "new-password" : "current-password"}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className="w-full bg-white border border-[#E8E8E8] rounded-xl px-10 py-2.5 text-sm focus:outline-none focus:border-[#88B078] focus:ring-1 focus:ring-[#88B078] transition-colors placeholder:text-[#6B6B6B] text-[#1A1A1A]"
                    placeholder="••••••••"
                    aria-label={T("login.passwordAria")}
                    aria-describedby={error ? "login-error" : undefined}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B6B6B] hover:text-[#1A1A1A] transition-colors"
                    aria-label={showPassword ? T("login.hidePassword") : T("login.showPassword")}
                    aria-pressed={showPassword}
                    aria-controls="login-password"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isRegister && (
                <div>
                  <label htmlFor="estheticianCode" className="block text-sm font-medium mb-1.5 text-[#1A1A1A]">
                    {T("login.estheticianCodeLabel")}
                  </label>
                  <div className="relative">
                    <UserPlus
                      aria-hidden="true"
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6B6B6B]"
                    />
                    <input
                      id="estheticianCode"
                      name="estheticianCode"
                      type="text"
                      value={form.estheticianCode}
                      onChange={(e) => setForm({ ...form, estheticianCode: e.target.value })}
                      className="w-full bg-white border border-[#E8E8E8] rounded-xl px-10 py-2.5 text-sm focus:outline-none focus:border-[#88B078] focus:ring-1 focus:ring-[#88B078] transition-colors placeholder:text-[#6B6B6B] text-[#1A1A1A]"
                      placeholder="EST-ABC123"
                      aria-label={T("login.codeAria")}
                    />
                  </div>
                  <p className="text-xs text-[#6B6B6B] mt-1">
                    {T("esthetician.codeHelp")}
                  </p>
                </div>
              )}

              {isRegister && TURNSTILE_SITE_KEY && <TurnstileWidget onToken={setTurnstileToken} />}

              {isRegister && (
                <label
                  htmlFor="biometricConsent"
                  className="flex items-start gap-3 rounded-xl border border-[#E8E8E8] bg-white p-3 cursor-pointer"
                >
                  <input
                    id="biometricConsent"
                    name="biometricConsent"
                    type="checkbox"
                    checked={biometricConsent}
                    onChange={(e) => setBiometricConsent(e.target.checked)}
                    required
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#88B078]"
                    aria-describedby="biometricConsent-text"
                  />
                  <span id="biometricConsent-text" className="text-xs leading-relaxed text-[#666666]">
                    {T("login.consentBefore")}
                    <Link href="/privacy" className="underline hover:text-[#1A1A1A]">
                      {T("login.consentLink")}
                    </Link>
                    {T("login.consentAfter")}
                  </span>
                </label>
              )}

              <Button type="submit" variant="primary" className="w-full py-5 h-auto text-base" disabled={loading}>
                {loading ? (
                  <span className="flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-[#1A1A1A]/30 border-t-[#1A1A1A] rounded-full animate-spin" />
                    {isRegister ? T("login.submittingRegister") : T("login.submittingSignin")}
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    {isRegister ? <UserPlus className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
                    {isRegister ? T("login.badge.register") : T("login.badge.signin")}
                  </span>
                )}
              </Button>

              {!isRegister && (
                <div className="text-center">
                  <Link
                    href="/forgot-password"
                    className="text-xs text-[#666666] hover:text-[#1A1A1A] transition-colors"
                  >
                    {T("login.forgot")}
                  </Link>
                </div>
              )}
            </form>

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[#E8E8E8]" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-3 text-[#6B6B6B]">{T("login.orContinueWith")}</span>
              </div>
            </div>

            <SocialLoginButtons onError={setError} />

            <div className="text-center mt-6">
              <p className="text-sm text-[#666666]">
                {isRegister ? "¿Ya tienes cuenta?" : "¿No tienes cuenta?"}{" "}
                <button
                  type="button"
                  onClick={() => {
                    setIsRegister(!isRegister)
                    setError("")
                  }}
                  className="text-[#1A1A1A] hover:underline font-medium"
                >
                  {isRegister ? T("login.link.signin") : T("login.link.register")}
                </button>
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="text-center mt-6">
          <Link
            href="/"
            className="text-sm text-[#666666] hover:text-[#1A1A1A] transition-colors inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {T("login.backHome")}
          </Link>
        </div>
      </div>
    </div>
  )
}
