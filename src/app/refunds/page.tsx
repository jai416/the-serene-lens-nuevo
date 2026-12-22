"use client"

import { ArrowLeft, Shield, RefreshCw, Calendar, MessageCircle, Scale } from "lucide-react"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { t, type TranslationKey } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

export default function RefundsPage() {
  const { locale } = useLocale()
  const T = (key: TranslationKey) => t(key, locale)

  return (
    <div className="min-h-screen px-4 py-12" style={{ backgroundColor: "#F8F9FA" }}>
      <div className="max-w-3xl mx-auto">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm mb-6" style={{ color: "#666666" }}>
          <ArrowLeft className="w-4 h-4" /> {T("legal.refunds.backHome")}
        </Link>

        <Badge variant="mint" className="mb-4 rounded-full px-4 py-1.5 border-0">
          <Scale className="w-3.5 h-3.5 mr-2" />
          {T("legal.refunds.badge")}
        </Badge>

        <h1 className="font-serif text-3xl sm:text-4xl font-semibold mb-3" style={{ color: "#1A1A1A" }}>
          {T("legal.refunds.title")}
          <span style={{ color: "#88B078" }}>{T("legal.refunds.titleAccent")}</span>
        </h1>
        <p className="mb-8" style={{ color: "#666666" }}>
          {T("legal.refunds.updated")}
        </p>

        <Card className="mb-6" style={{ backgroundColor: "white", borderColor: "#E8E8E8" }}>
          <CardContent className="p-6 sm:p-8 space-y-6 text-sm leading-relaxed" style={{ color: "#1A1A1A" }}>
            <section>
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: "#E2ECE0" }}>
                  <Shield className="w-5 h-5" style={{ color: "#88B078" }} />
                </div>
                <h2 className="font-serif text-lg font-semibold">{T("legal.refunds.commitment")}</h2>
              </div>
              <p style={{ color: "#666666" }}>{T("legal.refunds.commitmentBody")}</p>
            </section>

            <section>
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: "#E2ECE0" }}>
                  <RefreshCw className="w-5 h-5" style={{ color: "#88B078" }} />
                </div>
                <h2 className="font-serif text-lg font-semibold">{T("legal.refunds.when")}</h2>
              </div>
              <ul className="space-y-2 pl-4" style={{ color: "#666666" }}>
                {(["legal.refunds.when.d1", "legal.refunds.when.d2", "legal.refunds.when.d3", "legal.refunds.when.d4"] as TranslationKey[]).map((k) => (
                  <li key={k}>
                    {T(k)}
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: "#E2ECE0" }}>
                  <Calendar className="w-5 h-5" style={{ color: "#88B078" }} />
                </div>
                <h2 className="font-serif text-lg font-semibold">{T("legal.refunds.deadlines")}</h2>
              </div>
              <p style={{ color: "#666666" }}>{T("legal.refunds.deadlinesBody")}</p>
            </section>

            <section>
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: "#E2ECE0" }}>
                  <MessageCircle className="w-5 h-5" style={{ color: "#88B078" }} />
                </div>
                <h2 className="font-serif text-lg font-semibold">{T("legal.refunds.alternatives")}</h2>
              </div>
              <p className="mb-2" style={{ color: "#666666" }}>
                {T("legal.refunds.alternativesIntro")}
              </p>
              <ul className="space-y-2 pl-4" style={{ color: "#666666" }}>
                {(["legal.refunds.alternatives.d1", "legal.refunds.alternatives.d2", "legal.refunds.alternatives.d3"] as TranslationKey[]).map((k) => (
                  <li key={k}>
                    {T(k)}
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: "#E2ECE0" }}>
                  <Scale className="w-5 h-5" style={{ color: "#88B078" }} />
                </div>
                <h2 className="font-serif text-lg font-semibold">{T("legal.refunds.final")}</h2>
              </div>
              <p style={{ color: "#666666" }}>{T("legal.refunds.finalBody")}</p>
            </section>

            <section>
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: "#E2ECE0" }}>
                  <MessageCircle className="w-5 h-5" style={{ color: "#88B078" }} />
                </div>
                <h2 className="font-serif text-lg font-semibold">{T("legal.refunds.how")}</h2>
              </div>
              <p style={{ color: "#666666" }}>{T("legal.refunds.howBody")}</p>
            </section>
          </CardContent>
        </Card>

        <div className="text-center mt-8">
          <Link
            href="/pricing"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl font-medium transition-all"
            style={{ backgroundColor: "#88B078", color: "#1A1A1A" }}
          >
            {T("legal.refunds.cta")}
          </Link>
        </div>
      </div>
    </div>
  )
}
