/**
 * Tipos del SDK `sertropipay` (v1.4.9).
 *
 * El paquete no publica tipos (`types: None`), asi que declaramos aqui la
 * superficie que usamos. El SDK se carga en tiempo de ejecucion (nunca en el
 * bundle del cliente) porque lee `process.env.TROPIPAY_*` al importarse.
 */
declare module "sertropipay" {
  export interface TropipayPaymentCardPayload {
    reference: string
    concept: string
    description?: string
    amount: number
    currency?: string
    singleUse?: boolean
    expirationDays?: number
    lang?: string
    urlSuccess?: string
    urlFailed?: string
    urlNotification?: string
    paymentMethods?: string[]
  }

  export interface TropipayPaymentCardResult {
    id?: string
    shortUrl?: string
    qrImage?: string
    status?: string
    [key: string]: unknown
  }

  export interface TropipayClient {
    Authorize(): Promise<unknown>
    CreatePaymentCard(payload: TropipayPaymentCardPayload): Promise<{
      success?: { data?: TropipayPaymentCardResult }
      error?: unknown
    }>
  }

  export class Tropipay {
    static getInstance(): TropipayClient
  }
}
