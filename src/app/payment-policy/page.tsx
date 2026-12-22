import { Card, CardContent } from "@/components/ui/card"

export default function PaymentPolicyPage() {
  return (
    <div className="min-h-screen px-4 py-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold mb-6">
          Política de <span className="gradient-text">Pagos</span>
        </h1>
        <p className="text-sm text-[#666666] mb-8">Última actualización: diciembre 2026</p>

        <div className="space-y-6 text-sm text-[#666666] leading-relaxed">
          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">1. Métodos de pago</h2>
            <ul className="list-disc pl-4 space-y-1">
              <li><strong>PayPal:</strong> pagos internacionales seguros con tarjeta de crédito/débito o saldo PayPal.</li>
              <li><strong>Transfermóvil:</strong> pagos en CUP para usuarios en Cuba (verificación manual del comprobante).</li>
              <li><strong>QvaPay:</strong> pagos internacionales alternativos.</li>
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">2. Planes y precios</h2>
            <p className="mb-2">Los precios en USD se muestran a título informativo; la fuente oficial es la página de <a href="/pricing" className="text-[#4F7A3A] underline">Precios</a>.</p>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">Suscripciones mensuales</h3>
            <ul className="list-disc pl-4 space-y-1">
              <li><strong>Essential (gratuito):</strong> $0 — 3 análisis de piel con IA por mes</li>
              <li><strong>Premium:</strong> $7.99/mes</li>
              <li><strong>Pro:</strong> $9.99/mes</li>
              <li><strong>Pro+:</strong> $14.99/mes</li>
              <li><strong>Esteticista:</strong> $49.99/mes</li>
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">Suscripciones anuales</h3>
            <ul className="list-disc pl-4 space-y-1">
              <li><strong>Premium Anual:</strong> $79.99/año</li>
              <li><strong>Pro Anual:</strong> $99.99/año</li>
              <li><strong>Pro+ Anual:</strong> $149.99/año</li>
              <li><strong>Esteticista Anual:</strong> $499.99/año</li>
            </ul>
            <h3 className="font-medium text-[#1A1A1A] mt-3 mb-1">Paquetes de análisis (pago único)</h3>
            <ul className="list-disc pl-4 space-y-1">
              <li><strong>Pack Básico:</strong> $1.99 — 3 análisis</li>
              <li><strong>Pack Popular:</strong> $2.99 — 5 análisis</li>
              <li><strong>Pack de 10:</strong> $5.99 — 10 análisis</li>
              <li><strong>Pack Avanzado:</strong> $7.99 — 15 análisis</li>
              <li><strong>Pack de 25:</strong> $11.99 — 25 análisis</li>
            </ul>
            <p className="mt-2">Todos los paquetes de análisis están vigentes durante 30 días desde la compra.</p>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">3. Facturación</h2>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>El cobro es único por período:</strong> los planes mensuales dan acceso durante 30 días y los
                anuales durante 365 días desde la fecha de pago.
              </li>
              <li>
                <strong>No hay renovación automática</strong> ni cargos recurrentes: cuando el período termina, el plan
                expira y puedes seguir usándolo comprándolo de nuevo.
              </li>
              <li>
                El estado de tu pago y de tu plan lo puedes ver en cualquier momento en la app, en la sección
                <a href="/dashboard/subscription" className="text-[#4F7A3A] underline"> Mi Suscripción</a>.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">4. Cancelaciones</h2>
            <ul className="list-disc pl-4 space-y-1">
              <li>Como el cobro es único, no hay suscripción que cancelar ni cargos futuros que detener.</li>
              <li>Al terminar el período pagado, el plan expira automáticamente sin ningún cargo adicional.</li>
              <li>No se realizan reembolsos por períodos parciales no usados (ver Reembolsos).</li>
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">5. Reembolsos</h2>
            <ul className="list-disc pl-4 space-y-1">
              <li>No ofrecemos reembolsos por cambios de opinión.</li>
              <li>Los paquetes de análisis no son reembolsables.</li>
              <li>En caso de fallos técnicos comprobados, evaluamos cada caso individualmente.</li>
              <li>Para solicitar un reembolso, escribe a theserenelens@gmail.com.</li>
            </ul>
          </section>

          <section>
            <h2 className="font-serif text-lg font-semibold text-[#1A1A1A] mb-2">6. Contacto</h2>
            <p>Para dudas sobre pagos:</p>
            <p className="mt-1"><strong>Email:</strong> theserenelens@gmail.com</p>
          </section>
        </div>
      </div>
    </div>
  )
}
