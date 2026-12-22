"use client"

import { useSession, signOut } from "next-auth/react"
import { redirect, usePathname } from "next/navigation"
import { useState, useEffect } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { LocaleSwitcher } from "@/components/locale-switcher"
import { useLocale } from "@/lib/locale/locale-context"
import { t } from "@/lib/locale/translations"
import {
  Crown,
  Trash2,
  LogOut,
  Save,
  AlertCircle,
  User,
  Mail,
  Calendar,
  Activity,
  Bell,
  Loader2,
  Send
} from "lucide-react"
import { toast } from "sonner"
import { apiFetch } from "@/lib/csrf-client"

const PLAN_LABELS: Record<string, { en: string; es: string }> = {
  FREE: { en: "Essential", es: "Essential" },
  PREMIUM: { en: "Premium", es: "Premium" },
  PRO: { en: "Pro", es: "Pro" },
  PRO_PLUS: { en: "Pro+", es: "Pro+" },
  ESTHETICIAN: { en: "Esthetician", es: "Esteticista" }
}

export default function ProfilePage() {
  const pathname = usePathname()
  const { data: session, status, update } = useSession()
  const { locale } = useLocale()
  const user = session?.user
  const plan = user?.plan || "FREE"
  const planLabel = PLAN_LABELS[plan]?.[locale] || PLAN_LABELS[plan]?.en || plan
  const [name, setName] = useState(user?.name || "")
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [showDelete, setShowDelete] = useState(false)
  const [reminderFreq, setReminderFreq] = useState("weekly")
  const [reminderOn, setReminderOn] = useState(false)
  const [reminderLoading, setReminderLoading] = useState(true)

  useEffect(() => {
    fetch("/api/user/reminders")
      .then((r) => r.json())
      .then((d) => {
        const data = d?.data || d
        if (data) {
          setReminderFreq(data.frequency || "weekly")
          setReminderOn(data.enabled ?? false)
        }
      })
      .catch(() => {})
      .finally(() => setReminderLoading(false))
  }, [])

  if (status === "loading") return <div className="p-8 text-center text-[#666666]">{t("common.loading", locale)}</div>
  if (!session) redirect("/login?callbackUrl=" + encodeURIComponent(pathname))
  if (!user) return null

  const handleSave = async () => {
    setSaving(true)
    setSaveError("")
    try {
      const res = await apiFetch("/api/user/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name })
      })
      if (!res.ok) throw new Error()
      await update()
      toast.success(t("profile.saved", locale))
    } catch {
      setSaveError(t("profile.saveError", locale))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    try {
      const res = await apiFetch("/api/user/delete-account", { method: "DELETE" })
      if (!res.ok) throw new Error()
      toast.success(t("profile.accountDeleted", locale))
      signOut({ callbackUrl: "/" })
    } catch {
      toast.error(t("profile.deleteError", locale))
    }
  }

  const handleSaveReminder = async () => {
    try {
      const res = await apiFetch("/api/user/reminders", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ frequency: reminderFreq, enabled: reminderOn })
      })
      if (res.ok) toast.success("Recordatorio guardado")
      else toast.error("Error al guardar recordatorio")
    } catch {
      toast.error("Error al guardar recordatorio")
    }
  }

  return (
    <div className="min-h-screen px-4 py-6 md:py-8 bg-[#F8F9FA]">
      <div className="max-w-2xl mx-auto space-y-5">
        {/* User Card */}
        <Card className="p-6 border-0 shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
          <CardContent className="p-0">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-[#88B078] flex items-center justify-center text-xl font-bold text-[#1A1A1A] shrink-0">
                {(user.name || user.email || "U").charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <h1 className="font-serif text-xl font-semibold text-[#1A1A1A] truncate">
                    {user.name || t("common.user", locale)}
                  </h1>
                  <Badge className="rounded-full px-2.5 py-0.5 text-[10px] font-medium shrink-0 bg-[#E2ECE0] text-[#4F7A3A] border-0">
                    {planLabel}
                  </Badge>
                </div>
                <p className="text-sm text-[#666666]">{user.email}</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => signOut({ callbackUrl: "/login" })}>
                <LogOut className="w-3.5 h-3.5 mr-1" />
                {t("nav.logout", locale)}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Info Table */}
        <Card className="p-0 border border-[#E8E8E8]/60 overflow-hidden">
          <table className="w-full text-sm">
            <tbody>
              <tr className="border-b border-[#E8E8E8]/50">
                <td className="py-3.5 px-5 text-[#666666]">
                  <span className="flex items-center gap-2">
                    <User className="w-4 h-4" /> {t("profile.name", locale)}
                  </span>
                </td>
                <td className="py-3.5 px-5 text-[#1A1A1A] font-medium break-words">{user.name || "—"}</td>
              </tr>
              <tr className="border-b border-[#E8E8E8]/50">
                <td className="py-3.5 px-5 text-[#666666]">
                  <span className="flex items-center gap-2">
                    <Mail className="w-4 h-4" /> {t("profile.email", locale)}
                  </span>
                </td>
                <td className="py-3.5 px-5 text-[#1A1A1A] font-medium break-all">{user.email}</td>
              </tr>
              <tr className="border-b border-[#E8E8E8]/50">
                <td className="py-3.5 px-5 text-[#666666]">
                  <span className="flex items-center gap-2">
                    <Crown className="w-4 h-4" /> {t("profile.plan", locale)}
                  </span>
                </td>
                <td className="py-3.5 px-5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#1A1A1A]">{planLabel}</span>
                    <Button variant="ghost" size="sm" className="text-xs" asChild>
                      <Link href="/dashboard/subscription">{t("plan.manage", locale)}</Link>
                    </Button>
                  </div>
                </td>
              </tr>
              <tr className="border-b border-[#E8E8E8]/50">
                <td className="py-3.5 px-5 text-[#666666]">
                  <span className="flex items-center gap-2">
                    <Activity className="w-4 h-4" /> {t("profile.analyses", locale)}
                  </span>
                </td>
                <td className="py-3.5 px-5 text-[#1A1A1A] font-medium">
                  <Link href="/dashboard/history" className="text-[#4F7A3A] hover:underline">
                    {t("profile.viewHistory", locale)}
                  </Link>
                </td>
              </tr>
              <tr>
                <td className="py-3.5 px-5 text-[#666666]">
                  <span className="flex items-center gap-2">
                    <Calendar className="w-4 h-4" /> {t("profile.registered", locale)}
                  </span>
                </td>
                <td className="py-3.5 px-5 text-[#1A1A1A] font-medium">
                  {user.createdAt
                    ? new Date(user.createdAt).toLocaleDateString(locale === "en" ? "en-US" : "es-ES", {
                        year: "numeric",
                        month: "long",
                        day: "numeric"
                      })
                    : "—"}
                </td>
              </tr>
            </tbody>
          </table>
        </Card>

        {/* Language */}
        <Card className="p-5 border border-[#E8E8E8]/60">
          <CardContent className="p-0 flex items-center justify-between">
            <span className="text-sm font-medium text-[#1A1A1A]">{t("profile.language", locale)}</span>
            <LocaleSwitcher />
          </CardContent>
        </Card>

        {/* Edit Name */}
        <Card className="p-5 border border-[#E8E8E8]/60">
          <CardContent className="p-0 space-y-4">
            <label className="text-sm font-medium text-[#1A1A1A]">{t("profile.name", locale)}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-[#E8E8E8] bg-white px-4 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[#88B078] text-[#1A1A1A]"
              placeholder={t("profile.namePlaceholder", locale)}
            />
            {saveError && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#E07070]">
                <AlertCircle className="w-4 h-4" />
                {saveError}
              </div>
            )}
            <Button onClick={handleSave} disabled={saving} variant="primary" size="sm">
              <Save className="w-4 h-4 mr-1.5" />
              {saving ? t("profile.saving", locale) : t("profile.save", locale)}
            </Button>
          </CardContent>
        </Card>

        {/* Reminders */}
        <Card className="p-5 border border-[#E8E8E8]/60">
          <CardContent className="p-0">
            <h3 className="font-semibold text-sm text-[#1A1A1A] flex items-center gap-2 mb-3">
              <Bell className="w-4 h-4 text-[#4F7A3A]" />
              Recordatorios de cuidado
            </h3>
            <p className="text-xs text-[#666666] mb-4">
              Recibe recordatorios en la app (y por Telegram si vinculaste el bot) para analizar tu piel regularmente.
            </p>
            {reminderLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#666666]" />
            ) : (
              <div className="space-y-3">
                <label className="flex items-center justify-between">
                  <span className="text-sm text-[#1A1A1A]">Recordatorios activados</span>
                  <button
                    onClick={() => setReminderOn(!reminderOn)}
                    className={`w-10 h-5 rounded-full transition-colors relative ${reminderOn ? "bg-[#88B078]" : "bg-[#E2ECE0]"}`}
                  >
                    <span
                      className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${reminderOn ? "translate-x-5" : "translate-x-0.5"}`}
                    />
                  </button>
                </label>
                {reminderOn && (
                  <select
                    value={reminderFreq}
                    onChange={(e) => setReminderFreq(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E8E8] bg-white px-3 py-2 text-sm text-[#1A1A1A] focus:outline-none focus:ring-1 focus:ring-[#88B078]"
                  >
                    <option value="weekly">Cada semana</option>
                    <option value="biweekly">Cada 2 semanas</option>
                    <option value="monthly">Cada mes</option>
                  </select>
                )}
                <Button onClick={handleSaveReminder} variant="primary" size="sm">
                  <Save className="w-4 h-4 mr-1.5" />
                  Guardar recordatorio
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Telegram */}
        <Card className="p-5 border border-[#E8E8E8]/60">
          <CardContent className="p-0">
            <h3 className="font-semibold text-sm text-[#1A1A1A] flex items-center gap-2 mb-3">
              <Send className="w-4 h-4 text-[#2AABEE]" />
              Telegram
            </h3>
            {user?.telegramId ? (
              <div className="flex items-center gap-2 mb-2">
                <Badge variant="mint" className="rounded-full px-3 py-1 border-0">
                  Vinculado: {user.telegramId}
                </Badge>
              </div>
            ) : (
              <div>
                <p className="text-sm text-[#666666] mb-3">
                  Vincula tu cuenta de Telegram para recibir alertas, recordatorios y usar el asistente IA desde el
                  chat.
                </p>
                <div className="bg-[#F8F9FA] rounded-xl p-3 border border-[#E8E8E8]/50">
                  <p className="text-xs text-[#666666] mb-2 font-medium">Cómo vincular:</p>
                  <ol className="text-xs text-[#666666] space-y-1 list-decimal list-inside">
                    <li>
                      Busca <strong>@TheSereneLensBot</strong> en Telegram
                    </li>
                    <li>
                      Inicia el bot con <code className="bg-[#E2ECE0] px-1 rounded">/start</code>
                    </li>
                    <li>
                      Envía tu código de usuario: <code className="bg-[#E2ECE0] px-1 rounded">{user?.id}</code>
                    </li>
                  </ol>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Danger Zone */}
        <Card className="p-5 border border-[#FECACA]">
          <CardContent className="p-0">
            <h3 className="font-semibold text-sm text-[#E07070] flex items-center gap-2 mb-3">
              <Trash2 className="w-4 h-4" />
              {t("profile.deleteAccount", locale)}
            </h3>
            <p className="text-sm text-[#666666] mb-4">{t("profile.deleteWarning", locale)}</p>
            {showDelete ? (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setShowDelete(false)}>
                  {t("profile.cancel", locale)}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="border-[#E07070] text-[#E07070] hover:bg-[#FEF2F2]"
                  onClick={handleDelete}
                >
                  {t("profile.confirmDelete", locale)}
                </Button>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="border-[#E07070] text-[#E07070] hover:bg-[#FEF2F2]"
                onClick={() => setShowDelete(true)}
              >
                <Trash2 className="w-4 h-4 mr-1.5" />
                {t("profile.deleteAccount", locale)}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
