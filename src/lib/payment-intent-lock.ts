/**
 * Lock en proceso de intenciones de pago (auditoría FASE C).
 *
 * Dos creaciones simultáneas para el mismo usuario+plan comparten UNA sola
 * ejecución: sin lock, la ventana entre `findFirst` (dedup) y `create` deja
 * pasar ambas → dos facturas QvaPay para un mismo `Payment`, y la factura
 * huérfana sería cobrable sin estar rastreada (el webhook no la encontraría).
 *
 * Nota de diseño: el lock es en proceso (patrón idéntico a
 * `confirmPayPalOrder` de PHASE 2). Render ejecuta una sola instancia, así
 * que cubre la carrera real; entre instancias la garantía la da el reclamo
 * atómico de BD en la activación. Si algún día hay varias instancias, el
 * cierre definitivo es un índice único (ver propuestas de la auditoría).
 *
 * Los llamadores comparten el DATO (payload), no objetos Response: cada
 * request construye su propia respuesta sobre el mismo resultado.
 */
const inflight = new Map<string, Promise<unknown>>()

export async function runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key)
  if (existing) return existing as Promise<T>

  const run = (async () => fn())().finally(() => {
    inflight.delete(key)
  })
  inflight.set(key, run)
  return run as Promise<T>
}
