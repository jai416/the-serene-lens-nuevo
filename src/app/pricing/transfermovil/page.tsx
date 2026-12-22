import Link from "next/link"
import { ArrowLeft, Banknote, Clock, ShieldCheck } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { getTransferConfig } from "@/lib/transfer-payment"
import { PLANS } from "@/lib/pricing"
import ManualTransferForm from "./manual-form"

/**
 * Cobro manual por Transfermóvil (Cuba).
 *
 * El cliente ya hizo la transferencia y aquí deja el ID que puso en el
 * comprobante. El pago queda `pending` hasta que un admin lo valida y activa
 * el plan (flujo existente: validate-transfer → activate-transfer).
 */
export const metadata = {
  title: "Pagar por Transfermóvil | The Serene Lens",
  description:
    "Registra tu transferencia de Transfermóvil para activar tu plan. Revisamos el comprobante y activamos tu acceso.",
  robots: { index: true, follow: true }
}

const CUP_PLANS = PLANS.filter((p) => p.id !== "FREE")

export default function TransfermovilManualPage() {
  const config = getTransferConfig()

  return (
    <div className="min-h-screen pt-24 pb-16 px-4">
      <div className="max-w-2xl mx-auto">
        <Button variant="ghost" size="sm" className="mb-6" asChild>
          <Link href="/pricing">
            <ArrowLeft className="w-4 h-4 mr-1.5" />
            Volver a los planes
          </Link>
        </Button>

        <h1 className="font-serif text-3xl sm:text-4xl font-semibold mb-3">Pagar con Transfermóvil</h1>
        <p className="text-[#666666] mb-8">
          Si ya hiciste tu transferencia, deja aquí el ID que pusiste en el comprobante. Lo revisamos contra nuestro
          extracto y activamos tu plan. Si todavía no has pagado,{" "}
          <Link href="/pricing" className="text-[#4F7A3A] underline">
            empieza por elegir el plan
          </Link>
          .
        </p>

        <Card className="border-0 shadow-[0_4px_20px_rgba(32,38,31,0.06)] mb-6">
          <CardContent className="p-6">
            <h2 className="font-serif text-xl font-semibold mb-4 flex items-center gap-2">
              <Banknote className="w-5 h-5" />
              Datos de la transferencia
            </h2>
            <ul className="space-y-2 text-sm text-[#3E463D]">
              <li>
                <span className="text-[#666666]">Titular:</span> <strong>{config.holder || "Por confirmar"}</strong>
              </li>
              <li>
                <span className="text-[#666666]">Cuenta:</span>{" "}
                <strong className="font-mono">{config.account || "Por confirmar"}</strong>
              </li>
              <li className="text-[#666666]">
                Escribe el ID de tu transferencia en el campo de abajo: es el número que aparece como referencia en tu
                comprobante.
              </li>
            </ul>
          </CardContent>
        </Card>

        <ManualTransferForm
          plans={CUP_PLANS.map((p) => ({
            id: p.id,
            name: p.name,
            priceCUP: p.priceCUP,
            period: p.period
          }))}
        />

        <div className="mt-8 grid gap-3 sm:grid-cols-2 text-sm text-[#666666]">
          <p className="flex items-start gap-2">
            <Clock className="w-4 h-4 mt-0.5 shrink-0" />
            Revisamos los pagos en un plazo de 24 horas hábiles.
          </p>
          <p className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
            Recibirás una notificación en la app (y en Telegram si vinculaste el bot) en cuanto tu plan quede activo.
          </p>
        </div>
      </div>
    </div>
  )
}
