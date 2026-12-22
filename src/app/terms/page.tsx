"use client"

import { Card, CardContent } from "@/components/ui/card"
import { t, type TranslationKey } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

export default function TermsPage() {
  const { locale } = useLocale()
  const T = (key: TranslationKey) => t(key, locale)

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold mb-6">
          {T("legal.terms.title")}
          <span className="gradient-text">{T("legal.terms.titleAccent")}</span>
        </h1>
        <p className="text-sm text-[#666666] mb-8">{T("legal.updated")}</p>

        <div className="space-y-6 text-sm text-[#666666] leading-relaxed">
          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s1.title")}</h2>
            <p>{T("legal.terms.s1.body")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s2.title")}</h2>
            <p>{T("legal.terms.s2.body")}</p>
            <p className="mt-2">
              <strong>{T("legal.terms.s2.notMedical")}</strong>
            </p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s3.title")}</h2>
            <Card className="bg-[#FFF0F0] border-[#E07070]">
              <CardContent className="p-4 text-sm">
                <p className="font-semibold text-[#E07070] mb-1">{T("legal.terms.s3.warning")}</p>
                <ul className="list-disc pl-4 space-y-1 text-[#666666]">
                  {(["legal.terms.s3.d1", "legal.terms.s3.d2", "legal.terms.s3.d3", "legal.terms.s3.d4", "legal.terms.s3.d5", "legal.terms.s3.d6"] as TranslationKey[]).map((k) => (
                    <li key={k}>{T(k)}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s4.title")}</h2>
            <p className="mb-2">{T("legal.terms.s4.intro")}</p>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s4.d1", "legal.terms.s4.d2", "legal.terms.s4.d3", "legal.terms.s4.d4", "legal.terms.s4.d5"] as TranslationKey[]).map((k) => (
                <li key={k}>
                  <strong>{T(k)}</strong>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s5.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s5.d1", "legal.terms.s5.d2", "legal.terms.s5.d3", "legal.terms.s5.d4", "legal.terms.s5.d5", "legal.terms.s5.d6"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s6.title")}</h2>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.terms.s6.free")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s6.d1", "legal.terms.s6.d2"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.terms.s6.paid")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s6.d3", "legal.terms.s6.d4", "legal.terms.s6.d5", "legal.terms.s6.d6", "legal.terms.s6.d7", "legal.terms.s6.d8", "legal.terms.s6.d9"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.terms.s6.packs")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s6.d10", "legal.terms.s6.d11", "legal.terms.s6.d12"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.terms.s6.trial")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s6.d13", "legal.terms.s6.d14", "legal.terms.s6.d15"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">{T("legal.terms.s6.processing")}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s6.d16", "legal.terms.s6.d17", "legal.terms.s6.d18"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s7.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s7.d1", "legal.terms.s7.d2", "legal.terms.s7.d3", "legal.terms.s7.d4", "legal.terms.s7.d5", "legal.terms.s7.d6"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s8.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s8.d1", "legal.terms.s8.d2", "legal.terms.s8.d3", "legal.terms.s8.d4"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s9.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s9.d1", "legal.terms.s9.d2", "legal.terms.s9.d3", "legal.terms.s9.d4"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s10.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s10.d1", "legal.terms.s10.d2", "legal.terms.s10.d3", "legal.terms.s10.d4", "legal.terms.s10.d5"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s11.title")}</h2>
            <p>{T("legal.terms.s11.body")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s12.title")}</h2>
            <ul className="list-disc pl-4 space-y-1">
              {(["legal.terms.s12.d1", "legal.terms.s12.d2", "legal.terms.s12.d3", "legal.terms.s12.d4", "legal.terms.s12.d5", "legal.terms.s12.d6", "legal.terms.s12.d7"] as TranslationKey[]).map((k) => (
                <li key={k}>{T(k)}</li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s13.title")}</h2>
            <p>{T("legal.terms.s13.body")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s14.title")}</h2>
            <p>{T("legal.terms.s14.body")}</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">{T("legal.terms.s15.title")}</h2>
            <p>{T("legal.terms.s15.intro")}</p>
            <p className="mt-1">
              <strong>{T("legal.terms.s15.email")}</strong> theserenelens@gmail.com
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
