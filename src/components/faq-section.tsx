"use client"

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { t } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

export function FAQSection() {
  const { locale } = useLocale()
  const T = (key: Parameters<typeof t>[0]) => t(key, locale)

  return (
    <section className="py-20 sm:py-28 px-4 sm:px-8">
      <div className="max-w-3xl mx-auto">
        <div className="text-center mb-12">
          <Badge variant="secondary" className="mb-4 rounded-full px-4 py-1.5">
            {T("faq.title")}
          </Badge>
          <h2 className="font-serif text-3xl sm:text-4xl font-semibold mb-4 text-[#1A1A1A]">
            {T("faq.heading")}
          </h2>
        </div>

        <Card className="overflow-hidden">
          <CardContent className="p-0">
            <Accordion type="single" collapsible>
              {[1, 2, 3, 4].map((n) => (
                <AccordionItem key={n} value={String(n)}>
                  <AccordionTrigger className="px-6 py-4 text-sm font-medium text-[#1A1A1A]">
                    {T(`faq.q${n}` as Parameters<typeof t>[0])}
                  </AccordionTrigger>
                  <AccordionContent className="px-6 pb-4 text-sm text-[#666666]">
                    {T(`faq.a${n}` as Parameters<typeof t>[0])}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </CardContent>
        </Card>
      </div>
    </section>
  )
}
