import { describe, it, expect } from "vitest"
import { getClientIp, getSubnetKey } from "@/lib/client-ip"

function requestWith(headers: Record<string, string>): Request {
  return new Request("https://app.example/api", { headers })
}

describe("getClientIp", () => {
  it("usa la primera IP de x-forwarded-for", () => {
    expect(getClientIp(requestWith({ "x-forwarded-for": "1.2.3.4, 10.0.0.1, 10.0.0.2" }))).toBe("1.2.3.4")
  })

  it("cae a x-real-ip si no hay x-forwarded-for", () => {
    expect(getClientIp(requestWith({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8")
  })

  it("devuelve unknown sin cabeceras", () => {
    expect(getClientIp(requestWith({}))).toBe("unknown")
  })
})

describe("getSubnetKey", () => {
  it("IPv4 → subred /24 (mismo /24 ⇒ misma key)", () => {
    expect(getSubnetKey("1.2.3.4")).toBe("1.2.3.0/24")
    expect(getSubnetKey("1.2.3.9")).toBe(getSubnetKey("1.2.3.4"))
  })

  it("IPv4 → subred /24 (otro /24 ⇒ otra key)", () => {
    expect(getSubnetKey("1.2.4.4")).not.toBe(getSubnetKey("1.2.3.4"))
  })

  it("IPv4-mapped (::ffff:1.2.3.4) usa la parte IPv4 con /24", () => {
    expect(getSubnetKey("::ffff:1.2.3.4")).toBe("1.2.3.0/24")
    expect(getSubnetKey("::ffff:1.2.3.4")).toBe(getSubnetKey("1.2.3.99"))
  })

  it("IPv6 → prefijo /64 (comparten prefijo ⇒ misma key)", () => {
    expect(getSubnetKey("2001:db8:1a2b:3c4d:0001:0002:0003:0004")).toBe("2001:db8:1a2b:3c4d::/64")
    expect(getSubnetKey("2001:db8:1a2b:3c4d:9999:8888:7777:6666")).toBe(
      getSubnetKey("2001:db8:1a2b:3c4d:0001:0002:0003:0004")
    )
  })

  it("IPv6 → prefijo /64 (prefijo distinto ⇒ otra key)", () => {
    expect(getSubnetKey("2001:db8:1a2b:3c4e:0001:0002:0003:0004")).not.toBe(
      getSubnetKey("2001:db8:1a2b:3c4d:0001:0002:0003:0004")
    )
  })

  it("unknown ⇒ unknown", () => {
    expect(getSubnetKey("unknown")).toBe("unknown")
    expect(getSubnetKey("")).toBe("unknown")
  })
})
