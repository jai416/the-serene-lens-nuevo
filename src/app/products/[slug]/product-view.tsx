"use client"

/**
 * Vista de la ficha de producto (client) para respetar el selector de idioma.
 * El CONTENIDO de la ficha (nombre, descripciones, ingredientes) viene de la
 * BD y NO se traduce — solo la UI alrededor.
 */
import Link from "next/link"
import Image from "next/image"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { ArrowLeft } from "lucide-react"
import { SaveProductButton } from "@/components/save-product-button"
import { t, type TranslationKey } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

export interface ProductViewData {
  id: string
  name: string
  shortDesc: string | null
  description: string
  image: string | null
  category: string
  skinTypes: string | null
  ingredients: string | null
}

const SKIN_TYPE_KEYS: Record<string, TranslationKey> = {
  all: "products.skinType.all",
  oily: "products.skinType.oily",
  dry: "products.skinType.dry",
  combination: "products.skinType.combination",
  sensitive: "products.skinType.sensitive",
  normal: "products.skinType.normal"
}

export function ProductView({ product }: { product: ProductViewData }) {
  const { locale } = useLocale()
  const T = (key: TranslationKey) => t(key, locale)
  const skinTypeKey = product.skinTypes ? SKIN_TYPE_KEYS[product.skinTypes] : undefined

  return (
    <div className="max-w-4xl mx-auto">
      <Button variant="ghost" size="sm" className="mb-6" asChild>
        <Link href="/products">
          <ArrowLeft className="w-4 h-4 mr-1.5" />
          {T("products.backToList")}
        </Link>
      </Button>

      <div className="grid sm:grid-cols-2 gap-8">
        <div className="relative aspect-square rounded-2xl overflow-hidden bg-[#F8F9FA] border border-[#E8E8E8]">
          <Image
            src={product.image || "/images/placeholder.svg"}
            alt={product.name}
            fill
            className="object-cover"
            unoptimized={(product.image || "/images/placeholder.svg").endsWith(".svg")}
          />
        </div>

        <div>
          <Badge variant="secondary" className="mb-3">
            {product.category}
          </Badge>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold mb-3">{product.name}</h1>

          {product.shortDesc && <p className="text-sm text-[#666666] mb-2">{product.shortDesc}</p>}

          <p className="text-sm text-[#1A1A1A] mb-4">{product.description}</p>

          {product.skinTypes && product.skinTypes !== "all" && (
            <p className="text-sm mb-2">
              <span className="font-medium text-[#1A1A1A]">{T("products.skinTypeLabel")}</span>{" "}
              <span className="text-[#666666]">
                {skinTypeKey ? T(skinTypeKey) : product.skinTypes}
              </span>
            </p>
          )}

          {product.ingredients && (
            <Card className="bg-[#F8F9FA] border-[#E8E8E8] mt-4">
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-sm font-medium text-[#1A1A1A]">{T("products.ingredients")}</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <p className="text-xs text-[#666666] leading-relaxed">{product.ingredients}</p>
              </CardContent>
            </Card>
          )}

          <div className="mt-4">
            <SaveProductButton productId={product.id} className="w-full" />
          </div>
        </div>
      </div>
    </div>
  )
}
