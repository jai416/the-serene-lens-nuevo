"use client"

import { t, type TranslationKey } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

export default function PaymentPolicyPage() {
  const { locale } = useLocale()
  const T = (key: TranslationKey) => t(key, locale)

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold mb-6">
          {T("legal.payment.title")}
          <span className="gradient-text">{T("legal.payment.titleAccent")}</span>
        </h1>
        <p className="text-sm text-[#666666] mb-8">{T("legal.updated")}</p>

        <div className="space-y-6 text-sm text-[#666666] leading-relaxed">
          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.payment.s1.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.payment.s1.d1", "legal.payment.s1.d2", "legal.payment.s1.d3"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.payment.s2.title")}</h2>
            <p className="mb-2">{T("legal.payment.s2.intro")}</p>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.payment.s2.monthly")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.payment.s2.d1", "legal.payment.s2.d2", "legal.payment.s2.d3", "legal.payment.s2.d4", "legal.payment.s2.d5"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.payment.s2.annual")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.payment.s2.d6", "legal.payment.s2.d7", "legal.payment.s2.d8", "legal.payment.s2.d9"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.payment.s2.packs")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.payment.s2.d10", "legal.payment.s2.d11", "legal.payment.s2.d12", "legal.payment.s2.d13", "legal.payment.s2.d14"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
            <p className="mt-2">{T("legal.payment.s2.note")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.payment.s3.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.payment.s3.d1", "legal.payment.s3.d2", "legal.payment.s3.d3"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.payment.s4.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.payment.s4.d1", "legal.payment.s4.d2", "legal.payment.s4.d3"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.payment.s5.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.payment.s5.d1", "legal.payment.s5.d2", "legal.payment.s5.d3", "legal.payment.s5.d4"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.payment.s6.title")}</h2>
            <p>{T("legal.payment.s6.intro")}</p>
            <p className="mt-1">
              <strong>{T("legal.payment.s6.email")}</strong> theserenelens@gmail.com
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
