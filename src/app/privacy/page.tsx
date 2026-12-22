"use client"

import { Card, CardContent } from "@/components/ui/card"
import { t, type TranslationKey } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

/** Ítems cuyo valor de traducción incluye marcado simple (<code>/<strong>) propio y estático. */
const HTML_ITEMS: TranslationKey[] = [
  "legal.privacy.s2.d1",
  "legal.privacy.s3.d5",
  "legal.privacy.s5.contact",
  "legal.privacy.s6.notShared",
  "legal.privacy.s7.language"
]

function li(key: TranslationKey, locale: Parameters<typeof t>[1], extra = "") {
  const text = t(key, locale)
  if (HTML_ITEMS.includes(key)) {
    return (
      <li key={key} className={extra} dangerouslySetInnerHTML={{ __html: text }} />
    )
  }
  return (
    <li key={key} className={extra}>
      {text}
    </li>
  )
}

export default function PrivacyPage() {
  const { locale } = useLocale()
  const T = (key: TranslationKey) => t(key, locale)

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold mb-6">
          {T("legal.privacy.title")}
          <span className="gradient-text">{T("legal.privacy.titleAccent")}</span>
        </h1>
        <p className="text-sm text-[#666666] mb-8">{T("legal.updated")}</p>

        <div className="space-y-6 text-sm text-[#666666] leading-relaxed">
          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s1.title")}</h2>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s1.sub1")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s1.d1", "legal.privacy.s1.d2", "legal.privacy.s1.d3", "legal.privacy.s1.d4", "legal.privacy.s1.d5", "legal.privacy.s1.d6"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s1.sub2")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s1.d7", "legal.privacy.s1.d8", "legal.privacy.s1.d9", "legal.privacy.s1.d10"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s1.sub3")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s1.d11", "legal.privacy.s1.d12", "legal.privacy.s1.d13"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s2.title")}</h2>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s2.sub1")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s2.d1", "legal.privacy.s2.d2", "legal.privacy.s2.d3", "legal.privacy.s2.d4"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s2.sub2")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s2.d5", "legal.privacy.s2.d6"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s2.sub3")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s2.d7", "legal.privacy.s2.d8", "legal.privacy.s2.d9", "legal.privacy.s2.d10"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <p className="mt-2">{T("legal.privacy.s2.legalBasis")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s3.title")}</h2>
            <Card className="bg-[#E2ECE0]/30 border-[#88B078]">
              <CardContent className="p-4 text-sm">
                <ul className="list-disc pl-4 space-y-1">
                  {(["legal.privacy.s3.d1", "legal.privacy.s3.d2", "legal.privacy.s3.d3", "legal.privacy.s3.d4", "legal.privacy.s3.d5", "legal.privacy.s3.d6", "legal.privacy.s3.d7"] as TranslationKey[]).map((k) => li(k, locale))}
                </ul>
              </CardContent>
            </Card>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s4.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s4.d1", "legal.privacy.s4.d2", "legal.privacy.s4.d3", "legal.privacy.s4.d4", "legal.privacy.s4.d5", "legal.privacy.s4.d6"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s4.sub1")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s4.d7", "legal.privacy.s4.d8", "legal.privacy.s4.d9", "legal.privacy.s4.d10"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s5.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s5.d1", "legal.privacy.s5.d2", "legal.privacy.s5.d3", "legal.privacy.s5.d4", "legal.privacy.s5.d5", "legal.privacy.s5.d6"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <p className="mt-2" dangerouslySetInnerHTML={{ __html: T("legal.privacy.s5.contact") }} />
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s6.title")}</h2>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.privacy.s6.sub1")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s6.d1", "legal.privacy.s6.d2", "legal.privacy.s6.d3", "legal.privacy.s6.d4", "legal.privacy.s6.d5", "legal.privacy.s6.d6", "legal.privacy.s6.d7"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <p className="mt-2" dangerouslySetInnerHTML={{ __html: T("legal.privacy.s6.notShared") }} />
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s7.title")}</h2>
            <p>{T("legal.privacy.s7.intro")}</p>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s7.d1", "legal.privacy.s7.d2"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <p className="mt-2">{T("legal.privacy.s7.metrics")}</p>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.privacy.s7.d3", "legal.privacy.s7.d4", "legal.privacy.s7.d5"] as TranslationKey[]).map((k) => li(k, locale))}
            </ul>
            <p className="mt-1">{T("legal.privacy.s7.optOut")}</p>
            <p className="mt-1" dangerouslySetInnerHTML={{ __html: T("legal.privacy.s7.language") }} />
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s8.title")}</h2>
            <p>{T("legal.privacy.s8.body")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s9.title")}</h2>
            <p>{T("legal.privacy.s9.body")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s10.title")}</h2>
            <p>{T("legal.privacy.s10.body")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.privacy.s11.title")}</h2>
            <p>{T("legal.privacy.s11.intro")}</p>
            <p className="mt-1">
              <strong>{T("legal.privacy.s11.email")}</strong> theserenelens@gmail.com
            </p>
          </section>

          <div className="p-4 rounded-2xl bg-[#FFF9E6] border border-[#FCEAA6] mt-8">
            <p className="text-sm text-[#1A1A1A]">{T("legal.privacy.notice")}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
