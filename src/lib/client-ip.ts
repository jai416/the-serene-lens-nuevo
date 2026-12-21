/**
 * IP real del cliente para rate limiting.
 *
 * Detrás de Cloudflare/Render, `x-forwarded-for` contiene varias IPs
 * (cliente, edge de Cloudflare, internas) y las del medio CAMBIAN en cada
 * request. Usar la cadena completa como key de rate limit hace que cada
 * request genere una key distinta → el límite nunca bloquea.
 *
 * La primera posición es la IP original del cliente (convención XFF).
 */
export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for")
  if (xff) {
    const first = xff.split(",")[0]?.trim()
    if (first) return first
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown"
}

/**
 * Subred "gruesa" del cliente para una segunda capa de rate limiting.
 *
 * Motivo (fix 7): un atacante con VPN + emails temporales cambia de IP en cada
 * request, pero casi nunca de RANGO. Una cubeta por IP no basta; una por
 * subred sí (IPv4 /24, IPv6 /64).
 *
 * Trade-off documentado: en Cuba abundan CGNAT — muchos usuarios legítimos
 * comparten la misma subred. Por eso esta capa es un límite ALTO adicional
 * (se usa 10/día por subred en la rama guest de /api/analyze) y nunca
 * sustituye al límite por IP.
 */
export function getSubnetKey(ip: string): string {
  if (!ip || ip === "unknown") return "unknown"

  // IPv4 (incluye la parte v4 de una dirección IPv4-mapped "::ffff:1.2.3.4")
  const mapped = ip.match(/^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) {
    const parts = mapped[1].split(".")
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`
  }

  // IPv6: prefijo /64 (los primeros 4 hextets)
  if (ip.includes(":")) {
    const hextets = ip.split(":").filter((h, idx) => !(h === "" && idx > 0 && idx < ip.split(":").length - 1))
    return `${hextets.slice(0, 4).join(":")}::/64`
  }

  return ip
}
