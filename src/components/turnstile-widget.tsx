"use client"

import { useEffect, useRef } from "react"

/**
 * Widget de Cloudflare Turnstile (anti-abuso) para el registro.
 *
 * - Sólo se renderiza si existe `NEXT_PUBLIC_TURNSTILE_SITE_KEY`: sin la
 *   variable, el componente no pinta nada y el flujo de registro sigue igual
 *   que hasta hoy (el servidor tampoco exige el token sin el secreto).
 * - Carga el script de Turnstile una única vez y hace render explícito en
 *   un contenedor propio.
 * - El token se entrega por callback (`onToken`) para que el formulario lo
 *   incluya en el payload del registro.
 */

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || ""
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        options: { sitekey: string; callback: (token: string) => void; "error-callback"?: () => void }
      ) => string
      reset: (widgetId?: string) => void
    }
  }
}

let scriptLoading: Promise<void> | null = null

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve()
  if (window.turnstile) return Promise.resolve()
  if (scriptLoading) return scriptLoading

  scriptLoading = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`)
    const script = existing ?? document.createElement("script")
    if (!existing) {
      script.src = SCRIPT_SRC
      script.async = true
      document.head.appendChild(script)
    }
    script.addEventListener("load", () => resolve())
    script.addEventListener("error", () => reject(new Error("No se pudo cargar el script de Turnstile")))
  })
  return scriptLoading
}

export function TurnstileWidget({ onToken, onError }: { onToken: (token: string) => void; onError?: () => void }) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  // Callbacks en refs: si el padre re-renderiza (setForm, setError…), Turnstile
  // no se vuelve a montar y los callbacks siguen siendo los actuales.
  const onTokenRef = useRef(onToken)
  const onErrorRef = useRef(onError)
  // Actualizar los refs en un efecto, nunca durante el render (regla react-hooks/refs)
  useEffect(() => {
    onTokenRef.current = onToken
    onErrorRef.current = onError
  }, [onToken, onError])

  useEffect(() => {
    if (!SITE_KEY || !containerRef.current) return
    let cancelled = false

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return
        window.turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          callback: (token: string) => onTokenRef.current(token),
          "error-callback": () => onErrorRef.current?.()
        })
      })
      .catch(() => {
        onErrorRef.current?.()
      })

    return () => {
      cancelled = true
    }
  }, [])

  if (!SITE_KEY) return null

  return (
    <div
      ref={containerRef}
      className="cf-turnstile"
      role="checkbox"
      aria-label="Verificación anti-abuso"
      aria-checked={false}
    />
  )
}
