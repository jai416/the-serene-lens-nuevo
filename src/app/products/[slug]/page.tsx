import { notFound } from "next/navigation"
import { db } from "@/lib/db"

/**
 * La ficha de producto se renderiza EN RUNTIME (SSR), nunca en el build.
 *
 * MOTIVO (incidente real): igual que los artículos del blog, el prerender en
 * build hacía depender el despliegue de la BD ⇒ si la BD no respondía durante
 * `next build`, el build moría y no se publicaba nada. Ver
 * `src/app/blog/[slug]/page.tsx` y
 * `src/app/__tests__/build-db-independence.test.ts`.
 */
export const dynamic = "force-dynamic"
import type { Metadata } from "next"
import { jsonLdString } from "@/lib/json-ld"
import { ProductView, type ProductViewData } from "./product-view"

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const product = await db.product.findUnique({
    where: { slug, isActive: true },
    select: { name: true, shortDesc: true, description: true, image: true, slug: true, category: true }
  })

  if (!product) return { title: "Producto no encontrado" }

  const description = product.shortDesc || product.description.slice(0, 160)
  const url = `${process.env.NEXT_PUBLIC_APP_URL || ""}/products/${product.slug}`

  return {
    title: product.name,
    description,
    alternates: { canonical: url },
    openGraph: {
      title: product.name,
      description,
      type: "website",
      url,
      siteName: "The Serene Lens",
      locale: "es_ES",
      images: product.image ? [{ url: product.image, alt: product.name }] : []
    },
    twitter: {
      card: "summary_large_image",
      title: product.name,
      description,
      images: product.image ? [product.image] : []
    }
  }
}

export default async function ProductDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const product = await db.product.findUnique({
    where: { slug, isActive: true }
  })

  if (!product) notFound()

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || ""

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.shortDesc || product.description,
    image: product.image || undefined,
    sku: product.id,
    brand: {
      "@type": "Organization",
      name: "The Serene Lens"
    },
    category: product.category
  }

  const viewProduct: ProductViewData = {
    id: product.id,
    name: product.name,
    shortDesc: product.shortDesc,
    description: product.description,
    image: product.image,
    category: product.category,
    skinTypes: product.skinTypes,
    ingredients: product.ingredients
  }

  return (
    <div className="min-h-screen px-4 py-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd) }} />
      <ProductView product={viewProduct} />
    </div>
  )
}