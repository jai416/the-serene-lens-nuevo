"use client"

import { useState, useRef, useCallback, useEffect } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import {
  Scan,
  Camera,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Shield,
  User,
  ArrowLeft,
  ArrowRight,
  Droplets,
  ClipboardList,
  Trash2,
  Sparkles,
  Check
} from "lucide-react"
import WebcamCapture from "@/components/webcam-capture"
import { GuestResult } from "@/components/guest-result"
import Image from "next/image"
import { useSession } from "next-auth/react"
import { compressImage } from "@/lib/image-compression"
import { validatePhoto } from "@/lib/photo-quality"
import { getPhotoSteps } from "@/lib/photo-steps"
import { apiFetch } from "@/lib/csrf-client"
import {
  trackAnalysisStarted,
  trackAnalysisPhotoUploaded,
  trackAnalysisAbandoned,
  trackGuestAnalysisDone,
  trackAnalysisCompleted
} from "@/lib/tracking"
import { payloadSignature, nextIdemKey, restartIdemKey } from "@/lib/analysis-idempotency"
import Link from "next/link"
import { errMessage } from "@/lib/api-response"
const photoSteps = getPhotoSteps()
const STORAGE_KEY = "tsl_analysis_draft"

/** Clave idempotente POR INTENTO (formato aceptado por el servidor: [A-Za-z0-9_-]{16,64}). */
function makeIdemKey(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  } catch {
    /* sin crypto */
  }
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`
}

const STEPS = [
  { id: "consent", label: "Consentimiento" },
  { id: "photos", label: "Fotos" },
  { id: "data", label: "Datos" },
  { id: "review", label: "Analizar" }
] as const
type StepId = (typeof STEPS)[number]["id"]

function loadDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function saveDraft(data: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {}
}

function clearDraft() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {}
}

export default function AnalysisPage() {
  const router = useRouter()
  const { data: session, status } = useSession()
  const draft = loadDraft()
  const [step, setStep] = useState<StepId>("consent")
  const [consentAccepted, setConsentAccepted] = useState(draft?.consentAccepted === "true")
  const initialPhotos = Object.fromEntries(
    photoSteps.map((s) => [s.id, { file: null as File | null, preview: null as string | null }])
  )
  const [photos, setPhotos] = useState<Record<string, { file: File | null; preview: string | null }>>(initialPhotos)
  const [age, setAge] = useState(draft?.age || "")
  const [gender, setGender] = useState(draft?.gender || "")
  const [climate, setClimate] = useState(draft?.climate || "")
  const [concerns, setConcerns] = useState(draft?.concerns || "")
  const [routine, setRoutine] = useState(draft?.routine || "")
  const [error, setError] = useState("")
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [guestResult, setGuestResult] = useState<Record<string, unknown> | null>(null)
  const [activePhotoSlot, setActivePhotoSlot] = useState<string | null>(null)
  const [webcamSlot, setWebcamSlot] = useState<string | null>(null)
  const [direction, setDirection] = useState<"forward" | "backward">("forward")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const hasTrackedStart = useRef(false)
  const abandonTracked = useRef(false)

  //── M3.5.21: idempotencia y recuperación de trabajos ──
  const idemKeyRef = useRef<string>(makeIdemKey())
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [pollMessage, setPollMessage] = useState<string | null>(null)
  const pollStartedAt = useRef<number>(0)
  // F8 — firma del último payload enviado: la clave solo cambia si el payload
  // cambia (reintento idéntico = MISMA clave = mismo job en el servidor).
  const lastSigRef = useRef<string | null>(null)
  // F8 — el usuario ya empezó un flujo nuevo → el restore NO lo secuestra.
  const userStartedRef = useRef(false)

  const stepIndex = STEPS.findIndex((s) => s.id === step)
  const currentStep = step

  const goNext = () => {
    const idx = STEPS.findIndex((s) => s.id === currentStep)
    if (idx < STEPS.length - 1) {
      setDirection("forward")
      setStep(STEPS[idx + 1].id)
    }
  }

  const goBack = () => {
    const idx = STEPS.findIndex((s) => s.id === currentStep)
    if (idx > 0) {
      setDirection("backward")
      setStep(STEPS[idx - 1].id)
    }
  }

  const handlePhoto = useCallback(async (slotId: string, file: File) => {
    userStartedRef.current = true // F8: el flujo es del usuario; el restore no interviene
    if (!file.type.startsWith("image/")) {
      setError("Por favor selecciona una imagen válida")
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("La imagen no debe superar los 10MB")
      return
    }
    setError("")
    try {
      const quality = await validatePhoto(file)
      if (!quality.pass) {
        const reasons: string[] = []
        if (!quality.blur.pass) reasons.push(quality.blur.message || "Foto muy borrosa")
        if (!quality.brightness.pass)
          reasons.push(
            quality.brightness.message || (quality.brightness.value < 40 ? "Foto muy oscura" : "Foto muy sobreexpuesta")
          )
        setError(
          reasons.length > 0
            ? reasons.join(". ") + ". Toma una foto con mejor iluminación y enfoca bien."
            : "No pudimos verificar la calidad de la foto. Inténtalo de nuevo."
        )
        trackAnalysisPhotoUploaded(photoSteps.findIndex((s) => s.id === slotId) + 1, false)
        return
      }
      trackAnalysisPhotoUploaded(photoSteps.findIndex((s) => s.id === slotId) + 1, true)
      const compressed = await compressImage(file)
      const reader = new FileReader()
      reader.onload = (e) => {
        setPhotos((prev) => ({ ...prev, [slotId]: { file: compressed, preview: e.target?.result as string } }))
      }
      reader.readAsDataURL(compressed)
    } catch {
      setError("Error al procesar la imagen")
    }
  }, [])

  const handleWebcamCapture = useCallback(
    (blob: Blob) => {
      if (!webcamSlot) return
      const file = new File([blob], `webcam-${webcamSlot}-${Date.now()}.jpg`, { type: "image/jpeg" })
      handlePhoto(webcamSlot, file)
      setWebcamSlot(null)
    },
    [webcamSlot, handlePhoto]
  )

  const openWebcam = (slotId: string) => setWebcamSlot(slotId)

  useEffect(() => {
    const handleAbandon = () => {
      if (!abandonTracked.current) {
        abandonTracked.current = true
        const photoCount = Object.values(photos).filter((p) => p.file !== null).length
        trackAnalysisAbandoned(5, photoCount)
      }
    }
    window.addEventListener("beforeunload", handleAbandon)
    return () => window.removeEventListener("beforeunload", handleAbandon)
  }, [photos])

  useEffect(() => {
    const timeout = setTimeout(() => {
      saveDraft({ consentAccepted: String(consentAccepted), age, gender, climate, concerns, routine })
    }, 500)
    return () => clearTimeout(timeout)
  }, [consentAccepted, age, gender, climate, concerns, routine])

  // B4b — rehidratación del resultado invitado: si este navegador ya hizo
  // un análisis como invitado lo recuperamos (así el registro no pierde el
  // análisis). Sólo para visitantes: con cuenta manda el historial real.
  useEffect(() => {
    if (status !== "unauthenticated") return
    try {
      const raw = localStorage.getItem("tsl_guest_result")
      if (!raw) return
      const parsed = JSON.parse(raw) as Record<string, unknown> | null
      if (parsed && typeof parsed === "object") setGuestResult((prev) => prev ?? parsed)
    } catch {}
  }, [status])

  // F8 — cualquier campo materialmente relevante cambió = operación lógica
  // distinta → clave nueva; si NADA cambió, la clave se CONSERVA (el
  // reintento idéntico devuelve el mismo job en el servidor).
  const signatureInput = () => ({
    photoSlots: photoSteps.map((s) => {
      const f = photos[s.id]?.file
      return f ? { name: f.name, size: f.size, lastModified: f.lastModified } : null
    }),
    age,
    gender,
    climate,
    concerns,
    routine
  })
  useEffect(() => {
    const sig = payloadSignature(signatureInput())
    if (lastSigRef.current !== null) {
      idemKeyRef.current = nextIdemKey(idemKeyRef.current, lastSigRef.current, sig, makeIdemKey)
    }
    lastSigRef.current = sig
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos, age, gender, climate, concerns, routine])

  //── M3.5.21 — Recuperación tras recargar/reabrir (GET /api/analyze/active) ──
  // F8 — NUNCA secuestra un flujo nuevo: si el usuario ya subió fotos o
  // envió un análisis, el restore de un job reciente se descarta.
  useEffect(() => {
    if (status !== "authenticated") return
    if (userStartedRef.current) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await apiFetch("/api/analyze/active")
        if (!res.ok) return
        const d = await res.json()
        const job = d?.data ?? d
        if (cancelled || userStartedRef.current || !job?.jobId) return
        if (job.status === "COMPLETED" && job.analysisId) {
          router.push(`/analysis/results/${job.analysisId}`)
          return
        }
        if (job.status === "FAILED") {
          idemKeyRef.current = restartIdemKey(makeIdemKey) // fallo previo = nuevo intento
          setError(job.error || "El análisis anterior falló. Puedes intentarlo de nuevo.")
          return
        }
        if (job.status === "PENDING" || job.status === "PROCESSING") {
          setActiveJobId(String(job.jobId))
          setIsAnalyzing(true)
          setPollMessage("Retomando tu análisis en curso…")
        }
      } catch {
        /* sin conexión: la página sigue siendo usable */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [status, router])

  //── M3.5.21 — Polling del trabajo (la desconexión del navegador NUNCA cancela el job) ──
  useEffect(() => {
    if (!activeJobId) return
    pollStartedAt.current = Date.now()
    let stopped = false
    const tick = async () => {
      if (stopped) return
      if (Date.now() - pollStartedAt.current > 10 * 60 * 1000) {
        stopped = true
        setIsAnalyzing(false)
        setPollMessage(null)
        setActiveJobId(null)
        setError("Tu análisis sigue en el servidor. Revisa tu historial en unos minutos; no hace falta reintentar.")
        return
      }
      try {
        const res = await apiFetch(`/api/analyze/queue-status?jobId=${encodeURIComponent(activeJobId)}`)
        if (!res.ok) {
          stopped = true
          const d = await res.json().catch(() => null)
          setIsAnalyzing(false)
          setPollMessage(null)
          setActiveJobId(null)
          setError(errMessage(d, "No se pudo consultar el estado del análisis"))
          return
        }
        const d = await res.json()
        const st = d?.data ?? d
        if (st.status === "PENDING" || st.status === "QUEUED") {
          setPollMessage(st.position > 1 ? `En cola (posición ${st.position})…` : "Preparando tu análisis…")
        } else if (st.status === "PROCESSING") {
          setPollMessage("Analizando tu piel…")
        } else if (st.status === "COMPLETED") {
          if (st.analysisId) {
            stopped = true
            clearDraft()
            setActiveJobId(null)
            setPollMessage(null)
            setIsAnalyzing(false)
            router.push(`/analysis/results/${st.analysisId}`)
          }
          // sin analysisId aún: materializando → el siguiente tick lo resuelve
        } else if (st.status === "FAILED") {
          stopped = true
          setIsAnalyzing(false)
          setPollMessage(null)
          setActiveJobId(null)
          idemKeyRef.current = restartIdemKey(makeIdemKey) // fallo terminal = nuevo intento
          setError(st.error || "El análisis falló. Puedes intentarlo de nuevo.")
        }
      } catch {
        // Caída temporal de red: el job vive en el servidor y el siguiente tick reintenta
      }
    }
    const iv = setInterval(tick, 2500)
    void tick()
    return () => {
      stopped = true
      clearInterval(iv)
    }
  }, [activeJobId, router])

  const removePhoto = (slotId: string) => setPhotos((prev) => ({ ...prev, [slotId]: { file: null, preview: null } }))

  const requiredPhotosDone =
    photoSteps.length === 2
      ? photos.front.file !== null && photos.side.file !== null
      : photos.front.file !== null && photos.left.file !== null && photos.right.file !== null
  const photosCount = Object.values(photos).filter((p) => p.file !== null).length

  const handleAnalyze = async () => {
    if (!requiredPhotosDone) return
    userStartedRef.current = true // F8: un envío propio anula cualquier restore pendiente
    setIsAnalyzing(true)
    if (!hasTrackedStart.current) {
      hasTrackedStart.current = true
      trackAnalysisStarted()
    }

    const formData = new FormData()
    Object.entries(photos).forEach(([id, p]) => {
      if (p.file) formData.append("photos", p.file)
    })
    formData.append("age", age)
    formData.append("gender", gender)
    formData.append("climate", climate)
    formData.append("concerns", concerns)
    formData.append("routine", routine)
    // FASE A — el consentimiento aceptado en el paso inicial viaja al
    // servidor, que lo valida (defensa en profundidad).
    formData.append("consentAccepted", String(consentAccepted))

    try {
      const res = await apiFetch("/api/analyze", {
        method: "POST",
        headers: { "Idempotency-Key": idemKeyRef.current },
        body: formData
      })
      if (!res.ok) {
        const d = await res.json().catch(() => null)
        // F8 —409 = el servidor detectó otra operación bajo ESTA clave:
        // reinicio intencional con clave nueva. Cualquier otro error NO
        // renueva la clave: un reintento con el mismo payload debe devolver
        // el MISMO job (si el servidor ya lo creó, no se duplica).
        if (res.status === 409) idemKeyRef.current = restartIdemKey(makeIdemKey)
        throw new Error(errMessage(d, "Error al analizar"))
      }
      const payload = await res.json()
      // ok() envuelve en { success, data: {...} }; las respuestas raw (ej: cola 202) van directo
      const data = payload?.data ?? payload
      if (data.guest) {
        // Invitado: el resultado se muestra aquí (no se guardó en la cuenta)
        clearDraft()
        setGuestResult(data.result)
        setIsAnalyzing(false)
        // Embudo: registra que este navegador ya hizo un análisis como invitado
        // (lo consume el registro para emitir signup_from_guest)
        trackGuestAnalysisDone()
        // Evento CLAVE de activación: el invitado ya vio su primer análisis
        // (la Tasa de Activación se mide con analysis_completed).
        trackAnalysisCompleted("guest")
        try {
          localStorage.setItem("tsl_guest_analysis_done", "1")
        } catch {}
        try {
          localStorage.setItem("tsl_guest_analysis_done", "1")
        } catch {}
        // B4b — el resultado invitado se guarda en ESTE dispositivo: así la
        // promesa del paywall ("no pierdas este resultado") es cierta y el
        // registro no lo descarta.
        try {
          localStorage.setItem("tsl_guest_result", JSON.stringify(data.result ?? null))
        } catch {}
        return
      }
      if (data.jobId) {
        // M3.5.21: trabajo persistente e idempotente → polling con la MISMA clave
        // (un reenvío con la misma clave devuelve este mismo job: sin doble IA).
        // F8: el borrador NO se borra aquí — se limpia al COMPLETED (o si el
        // usuario empieza otro flujo), para no perder datos si el job falla.
        setActiveJobId(String(data.jobId))
        setError("")
        setPollMessage(
          data.status === "QUEUED" || data.position > 1
            ? `En cola (posición ${data.position})…`
            : "Preparando tu análisis…"
        )
        return
      }
      if (data.analysis?.id) {
        // Compatibilidad: respuesta síncrona legacy
        clearDraft()
        router.push(`/analysis/results/${data.analysis.id}`)
      } else {
        throw new Error("Respuesta inesperada del servidor. Intenta de nuevo.")
      }
    } catch (e: any) {
      // F8 — la clave NO se renueva aquí: si el request llegó al servidor y la
      // respuesta se perdió, el reintento con la MISMA clave reutiliza el job
      // (sin doble IA ni doble cargo). La firma del payload solo regenera la
      // clave cuando los datos cambian (efecto de firma) o en409/fallo terminal.
      setError(e.message || "Error al analizar las imágenes")
      setIsAnalyzing(false)
    }
  }

  const handleTriggerUpload = (slotId: string) => {
    setActivePhotoSlot(slotId)
    fileInputRef.current?.click()
  }
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file && activePhotoSlot) {
      handlePhoto(activePhotoSlot, file)
    }
    e.target.value = ""
    setActivePhotoSlot(null)
  }
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }
  const handleDrop = (e: React.DragEvent, slotId: string) => {
    e.preventDefault()
    e.stopPropagation()
    const file = e.dataTransfer.files?.[0]
    if (file) handlePhoto(slotId, file)
  }

  const canGoNext = () => {
    if (currentStep === "consent") return consentAccepted
    if (currentStep === "photos") return requiredPhotosDone
    if (currentStep === "data") return age !== "" && gender !== "" && climate !== ""
    return true
  }

  if (guestResult) {
    return (
      <div className="min-h-screen" style={{ backgroundColor: "#F8F9FA" }}>
        <div className="max-w-2xl mx-auto px-4 py-8">
          <GuestResult result={guestResult} />
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen" style={{ backgroundColor: "#F8F9FA" }}>
      <div className="max-w-2xl mx-auto px-4 py-8">
        {/* Aviso para invitados */}
        {status === "unauthenticated" && (
          <div className="mb-6 p-3.5 rounded-xl bg-[#E2ECE0] border border-[#88B078]/30 text-center">
            <p className="text-xs text-[#1A1A1A]">
              Puedes analizar tu piel <strong>sin registrarte</strong> (1 análisis al día). Crea una cuenta gratis para
              guardar tu historial y repetir cuando quieras.
            </p>
          </div>
        )}
        {/* Header */}
        <div className="text-center mb-8">
          <Badge variant="mint" className="mb-4 rounded-full px-4 py-1.5 border-0">
            <Scan className="w-3.5 h-3.5 mr-2" />
            Análisis de Piel
          </Badge>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold mb-2" style={{ color: "#1A1A1A" }}>
            Conoce tu Piel
          </h1>
          <p style={{ color: "#666666" }}>Completa los pasos para recibir observaciones cosméticas personalizadas.</p>
        </div>

        {/* Progress bar */}
        <ol className="flex items-center justify-center gap-2 mb-8" aria-label="Pasos del analisis">
          {STEPS.map((s, i) => (
            <li key={s.id} className="flex items-center gap-2" aria-current={stepIndex === i ? "step" : undefined}>
              <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all ${
                  stepIndex >= i ? "bg-[#88B078] text-[#1A1A1A]" : "bg-[#E8E8E8] text-[#666666]"
                }`}
              >
                <span
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold"
                  style={{ backgroundColor: stepIndex >= i ? "rgba(0,0,0,0.15)" : "rgba(0,0,0,0.08)" }}
                >
                  {stepIndex > i ? <Check className="w-3 h-3" /> : i + 1}
                </span>
                {s.label}
              </div>
              {i < STEPS.length - 1 && (
                <div className={`w-6 h-0.5 ${stepIndex > i ? "bg-[#88B078]" : "bg-[#E8E8E8]"}`} />
              )}
            </li>
          ))}
        </ol>

        {error && !isAnalyzing && (
          <div
            className="flex items-center gap-2 p-4 mb-6 rounded-xl"
            style={{ backgroundColor: "#FEF2F2", border: "1px solid #FECACA" }}
          >
            <AlertCircle className="w-4 h-4 flex-shrink-0" style={{ color: "#E07070" }} />
            <span className="text-sm" style={{ color: "#E07070" }}>
              {error}
            </span>
          </div>
        )}

        {isAnalyzing && pollMessage && (
          <div className="mb-4 p-3 rounded-xl bg-[#E2ECE0] border border-[#88B078] text-center text-sm text-[#1A1A1A]">
            {pollMessage}
          </div>
        )}
        {!isAnalyzing ? (
          <div className="space-y-6">
            {/* ─── STEP 1: Consentimiento ─── */}
            {currentStep === "consent" && (
              <section className="bg-white rounded-[20px] border p-6 animate-fadeIn" style={{ borderColor: "#E8E8E8" }}>
                <div className="flex items-center gap-3 mb-4">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center"
                    style={{ backgroundColor: "#88B078" }}
                  >
                    <Shield className="w-5 h-5" style={{ color: "#1A1A1A" }} />
                  </div>
                  <h2 className="font-serif text-lg font-semibold" style={{ color: "#1A1A1A" }}>
                    Consentimiento
                  </h2>
                </div>

                <div
                  className="text-sm leading-relaxed mb-4 p-4 rounded-xl"
                  style={{ color: "#666666", backgroundColor: "#F8F9FA", border: "1px solid #E8E8E8" }}
                >
                  <p className="mb-2 font-medium" style={{ color: "#1A1A1A" }}>
                    ¿Qué pasa con tus fotos?
                  </p>
                  <ul className="list-disc pl-4 space-y-1 mb-3">
                    <li>
                      Las fotos se envían a un proveedor de IA (<strong>NVIDIA</strong>, con Gemini como respaldo) para
                      el análisis.
                    </li>
                    <li>No se usan para entrenar modelos ni se comparten con terceros.</li>
                    <li>Puedes eliminar tus fotos y análisis en cualquier momento desde tu dashboard.</li>
                    <li>
                      Puedes solicitar la eliminación completa de tus datos escribiendo a theserenelens@gmail.com.
                    </li>
                  </ul>
                  <p className="mb-2 font-medium" style={{ color: "#1A1A1A" }}>
                    Importante
                  </p>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>
                      Esta herramienta realiza <strong>observaciones cosméticas</strong> basadas en fotografías, no
                      diagnósticos médicos.
                    </li>
                    <li>No sustituye a dermatólogos ni profesionales de la salud.</li>
                    <li>La IA puede cometer errores. Verifica siempre con un profesional.</li>
                    <li>Puedes retirar tu consentimiento en cualquier momento.</li>
                  </ul>
                </div>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consentAccepted}
                    onChange={(e) => setConsentAccepted(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded"
                    style={{ accentColor: "#88B078", borderColor: "#E8E8E8" }}
                  />
                  <span className="text-sm" style={{ color: "#666666" }}>
                    He leído y acepto. Entiendo que esto no es un diagnóstico médico y acepto el tratamiento de mis
                    fotos por IA (NVIDIA, con Gemini como respaldo) según la{" "}
                    <Link href="/privacy" className="underline hover:text-[#4F7A3A]">
                      Política de Privacidad
                    </Link>
                    .
                  </span>
                </label>

                <div className="flex justify-end mt-6">
                  <Button onClick={goNext} disabled={!consentAccepted} variant="primary" className="px-8">
                    Continuar <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                </div>
              </section>
            )}

            {/* ─── STEP 2: Fotos ─── */}
            {currentStep === "photos" && (
              <section className="bg-white rounded-[20px] border p-6 animate-fadeIn" style={{ borderColor: "#E8E8E8" }}>
                <div className="flex items-center gap-3 mb-4">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center"
                    style={{ backgroundColor: "#88B078" }}
                  >
                    <Camera className="w-5 h-5" style={{ color: "#1A1A1A" }} />
                  </div>
                  <div>
                    <h2 className="font-serif text-lg font-semibold" style={{ color: "#1A1A1A" }}>
                      Fotos
                    </h2>
                    <p className="text-xs" style={{ color: "#666666" }}>
                      {photosCount}/{photoSteps.filter((s) => s.required).length} fotos obligatorias
                    </p>
                  </div>
                </div>

                <div className="text-sm text-[#666666] bg-[#E2ECE0] p-4 rounded-xl mb-4">
                  Toma tus fotos en un lugar bien iluminado, sin filtros ni maquillaje. La IA analizará textura, poros,
                  hidratación y más.
                </div>

                <div className="grid grid-cols-2 gap-4">
                  {photoSteps.map((slot) => {
                    const photo = photos[slot.id]
                    const hasPhoto = photo?.file !== null
                    return (
                      <div key={slot.id} onDragOver={handleDragOver} onDrop={(e) => handleDrop(e, slot.id)}>
                        {hasPhoto ? (
                          <div
                            className="relative aspect-square rounded-xl overflow-hidden"
                            style={{ border: "1px solid #E8E8E8" }}
                          >
                            <Image
                              src={photo.preview!}
                              alt={slot.label}
                              fill
                              className="object-cover"
                              loading="lazy"
                              fetchPriority="low"
                            />
                            <div className="absolute inset-0 bg-black/0 hover:bg-black/10 transition-colors" />
                            <button
                              onClick={() => removePhoto(slot.id)}
                              className="absolute top-2 right-2 text-xs px-2.5 py-1.5 rounded-full shadow-sm backdrop-blur-sm"
                              style={{
                                backgroundColor: "rgba(255,255,255,0.9)",
                                color: "#666666",
                                border: "1px solid #E8E8E8"
                              }}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                            <div
                              className="absolute bottom-2 left-2 text-xs px-2.5 py-1 rounded-full font-medium backdrop-blur-sm"
                              style={{
                                backgroundColor: "rgba(255,255,255,0.9)",
                                color: "#1A1A1A",
                                border: "1px solid #E8E8E8"
                              }}
                            >
                              <CheckCircle2 className="w-3 h-3 inline mr-1" style={{ color: "#88B078" }} />
                              {slot.label}
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <button
                              onClick={() => handleTriggerUpload(slot.id)}
                              className="w-full aspect-square rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1.5 transition-all hover:opacity-80"
                              style={{ borderColor: "#E8E8E8", backgroundColor: "#F8F9FA" }}
                            >
                              <Camera className="w-6 h-6" style={{ color: "#666666" }} />
                              <span className="text-xs font-medium" style={{ color: "#666666" }}>
                                Agregar
                              </span>
                              <span className="text-[10px]" style={{ color: "#666666" }}>
                                {slot.label}
                              </span>
                            </button>
                            <button
                              onClick={() => openWebcam(slot.id)}
                              className="w-full text-xs py-2 rounded-lg border flex items-center justify-center gap-1.5 transition-all hover:opacity-80"
                              style={{ borderColor: "#88B078", color: "#88B078", backgroundColor: "#E2ECE0" }}
                            >
                              <Camera className="w-3.5 h-3.5" /> Cámara
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

                <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />

                <div className="flex justify-between mt-6">
                  <Button onClick={goBack} variant="outline" className="px-6">
                    <ArrowLeft className="w-4 h-4 mr-2" /> Atrás
                  </Button>
                  <Button onClick={goNext} disabled={!requiredPhotosDone} variant="primary" className="px-8">
                    Continuar <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                </div>
              </section>
            )}

            {/* ─── STEP 3: Datos ─── */}
            {currentStep === "data" && (
              <section className="bg-white rounded-[20px] border p-6 animate-fadeIn" style={{ borderColor: "#E8E8E8" }}>
                <div className="flex items-center gap-3 mb-4">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center"
                    style={{ backgroundColor: "#88B078" }}
                  >
                    <User className="w-5 h-5" style={{ color: "#1A1A1A" }} />
                  </div>
                  <h2 className="font-serif text-lg font-semibold" style={{ color: "#1A1A1A" }}>
                    Sobre ti
                  </h2>
                </div>

                <div
                  className="text-sm text-[#666666] bg-[#F8F9FA] p-4 rounded-xl mb-4"
                  style={{ border: "1px solid #E8E8E8" }}
                >
                  Estos datos ayudan a la IA a personalizar mejor las recomendaciones. Toda la información es anónima.
                </div>

                <div className="grid grid-cols-3 gap-4 mb-4">
                  <div>
                    <label
                      className="text-sm font-medium mb-1.5 block"
                      style={{ color: "#1A1A1A" }}
                      htmlFor="analysis-edad"
                    >
                      Edad
                    </label>
                    <select
                      id="analysis-edad"
                      value={age}
                      onChange={(e) => setAge(e.target.value)}
                      className="w-full rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#88B078] appearance-none"
                      style={{ border: "1px solid #E8E8E8", backgroundColor: "white", color: "#1A1A1A" }}
                    >
                      <option value="">Selecciona</option>
                      {["<18", "18-24", "25-30", "31-40", "41-50", "51+"].map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      className="text-sm font-medium mb-1.5 block"
                      style={{ color: "#1A1A1A" }}
                      htmlFor="analysis-sexo"
                    >
                      Sexo
                    </label>
                    <select
                      id="analysis-sexo"
                      value={gender}
                      onChange={(e) => setGender(e.target.value)}
                      className="w-full rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#88B078] appearance-none"
                      style={{ border: "1px solid #E8E8E8", backgroundColor: "white", color: "#1A1A1A" }}
                    >
                      <option value="">Selecciona</option>
                      <option value="femenino">Femenino</option>
                      <option value="masculino">Masculino</option>
                      <option value="otro">Otro</option>
                    </select>
                  </div>
                  <div>
                    <label
                      className="text-sm font-medium mb-1.5 block"
                      style={{ color: "#1A1A1A" }}
                      htmlFor="analysis-clima"
                    >
                      Clima
                    </label>
                    <select
                      id="analysis-clima"
                      value={climate}
                      onChange={(e) => setClimate(e.target.value)}
                      className="w-full rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#88B078] appearance-none"
                      style={{ border: "1px solid #E8E8E8", backgroundColor: "white", color: "#1A1A1A" }}
                    >
                      <option value="">Selecciona</option>
                      <option value="tropical">Tropical</option>
                      <option value="seco">Seco/Árido</option>
                      <option value="templado">Templado</option>
                      <option value="frio">Frío</option>
                      <option value="humedo">Húmedo</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <label
                      className="text-sm font-medium mb-1.5 block flex items-center gap-2"
                      style={{ color: "#1A1A1A" }}
                      htmlFor="analysis-preocupaciones"
                    >
                      <Droplets className="w-4 h-4" style={{ color: "#666666" }} />
                      Principales preocupaciones
                    </label>
                    <textarea
                      id="analysis-preocupaciones"
                      value={concerns}
                      onChange={(e) => setConcerns(e.target.value)}
                      placeholder="Ej: manchas, arrugas, ojeras, piel opaca, poros abiertos..."
                      className="w-full rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#88B078] min-h-[80px] resize-none placeholder-[#666666]"
                      style={{ border: "1px solid #E8E8E8", backgroundColor: "white", color: "#1A1A1A" }}
                    />
                  </div>
                  <div>
                    <label
                      className="text-sm font-medium mb-1.5 block flex items-center gap-2"
                      style={{ color: "#1A1A1A" }}
                      htmlFor="analysis-rutina"
                    >
                      <ClipboardList className="w-4 h-4" style={{ color: "#666666" }} />
                      Rutina actual
                    </label>
                    <textarea
                      id="analysis-rutina"
                      value={routine}
                      onChange={(e) => setRoutine(e.target.value)}
                      placeholder="Ej: lavo mi cara con jabón neutro y uso crema hidratante..."
                      className="w-full rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#88B078] min-h-[80px] resize-none placeholder-[#666666]"
                      style={{ border: "1px solid #E8E8E8", backgroundColor: "white", color: "#1A1A1A" }}
                    />
                  </div>
                </div>

                <div className="flex justify-between mt-6">
                  <Button onClick={goBack} variant="outline" className="px-6">
                    <ArrowLeft className="w-4 h-4 mr-2" /> Atrás
                  </Button>
                  <Button onClick={goNext} disabled={!age || !gender || !climate} variant="primary" className="px-8">
                    Revisar <ArrowRight className="w-4 h-4 ml-2" />
                  </Button>
                </div>
              </section>
            )}

            {/* ─── STEP 4: Revisar y Analizar ─── */}
            {currentStep === "review" && (
              <section className="bg-white rounded-[20px] border p-6 animate-fadeIn" style={{ borderColor: "#E8E8E8" }}>
                <div className="flex items-center gap-3 mb-4">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center"
                    style={{ backgroundColor: "#88B078" }}
                  >
                    <Sparkles className="w-5 h-5" style={{ color: "#1A1A1A" }} />
                  </div>
                  <h2 className="font-serif text-lg font-semibold" style={{ color: "#1A1A1A" }}>
                    Revisar y Analizar
                  </h2>
                </div>

                {/* Resumen fotos */}
                <div className="grid grid-cols-3 gap-2 mb-4">
                  {photoSteps.map((slot) => {
                    const photo = photos[slot.id]
                    return (
                      <div
                        key={slot.id}
                        className="aspect-square rounded-xl overflow-hidden relative"
                        style={{ border: "1px solid #E8E8E8", backgroundColor: "#F8F9FA" }}
                      >
                        {photo?.file ? (
                          <Image
                            src={photo.preview!}
                            alt={slot.label}
                            fill
                            className="object-cover"
                            loading="lazy"
                            fetchPriority="low"
                          />
                        ) : (
                          <div
                            className="flex items-center justify-center h-full text-[10px]"
                            style={{ color: "#666666" }}
                          >
                            Sin foto
                          </div>
                        )}
                        <div
                          className="absolute bottom-1 left-1 text-[10px] px-1.5 py-0.5 rounded font-medium backdrop-blur-sm"
                          style={{ backgroundColor: "rgba(255,255,255,0.85)", color: "#1A1A1A" }}
                        >
                          {slot.label}
                        </div>
                      </div>
                    )
                  })}
                </div>

                {/* Resumen datos */}
                <div
                  className="text-sm space-y-2 mb-6 p-4 rounded-xl"
                  style={{ backgroundColor: "#F8F9FA", border: "1px solid #E8E8E8" }}
                >
                  <p>
                    <span style={{ color: "#666666" }}>Edad:</span>{" "}
                    <span style={{ color: "#1A1A1A" }}>{age || "—"}</span>
                  </p>
                  <p>
                    <span style={{ color: "#666666" }}>Sexo:</span>{" "}
                    <span style={{ color: "#1A1A1A" }}>{gender || "—"}</span>
                  </p>
                  <p>
                    <span style={{ color: "#666666" }}>Clima:</span>{" "}
                    <span style={{ color: "#1A1A1A" }}>{climate || "—"}</span>
                  </p>
                  {concerns && (
                    <p>
                      <span style={{ color: "#666666" }}>Preocupaciones:</span>{" "}
                      <span style={{ color: "#1A1A1A" }}>{concerns}</span>
                    </p>
                  )}
                  {routine && (
                    <p>
                      <span style={{ color: "#666666" }}>Rutina:</span>{" "}
                      <span style={{ color: "#1A1A1A" }}>{routine}</span>
                    </p>
                  )}
                </div>

                <div className="flex justify-between">
                  <Button onClick={goBack} variant="outline" className="px-6">
                    <ArrowLeft className="w-4 h-4 mr-2" /> Atrás
                  </Button>
                  <button
                    onClick={handleAnalyze}
                    className="inline-flex items-center justify-center px-10 py-4 rounded-[20px] font-semibold text-base transition-all shadow-[0_4px_16px_rgba(136,176,120,0.25)] hover:shadow-[0_8px_24px_rgba(136,176,120,0.35)]"
                    style={{ backgroundColor: "#88B078", color: "#1A1A1A" }}
                  >
                    <Scan className="w-5 h-5 mr-2" />
                    Analizar mi piel
                  </button>
                </div>
              </section>
            )}
          </div>
        ) : (
          /* ─── Analyzing State ─── */
          <div className="text-center py-16">
            <div className="relative w-24 h-24 mx-auto mb-8">
              <div
                className="w-24 h-24 rounded-full flex items-center justify-center"
                style={{ backgroundColor: "#88B078" }}
              >
                <Loader2 className="w-10 h-10 animate-spin" style={{ color: "#1A1A1A" }} />
              </div>
            </div>
            <h2 className="font-serif text-xl font-semibold mb-2" style={{ color: "#1A1A1A" }}>
              Analizando tus fotos...
            </h2>
            <p className="text-sm max-w-sm mx-auto" style={{ color: "#666666" }}>
              Estamos examinando las características visibles desde múltiples ángulos. Esto toma solo unos segundos.
            </p>
            <div
              className="mt-8 max-w-xs mx-auto h-1 rounded-full overflow-hidden"
              style={{ backgroundColor: "#E8E8E8" }}
              role="progressbar"
              aria-label="Progreso del análisis"
            >
              <div className="h-full w-1/3 rounded-full animate-pulse" style={{ backgroundColor: "#88B078" }} />
            </div>
          </div>
        )}

        {webcamSlot && <WebcamCapture onCapture={handleWebcamCapture} onClose={() => setWebcamSlot(null)} />}
      </div>
    </div>
  )
}
