import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import { join } from "path"

const PANEL = join(process.cwd(), "src", "app", "admin", "transfers", "page.tsx")
const API = join(process.cwd(), "src", "app", "api", "admin", "transfers", "route.ts")

/**
 * Guardián del panel de transferencias (CUP): los tres controles que el admin
 * necesita para cobrar en Cuba no deben desaparecer sin que el CI lo note.
 */
describe("panel /admin/transfers", () => {
  const panel = readFileSync(PANEL, "utf-8")
  const api = readFileSync(API, "utf-8")

  it("ofrece botón de rechazar (usa cancel-transfer) con confirmación", () => {
    expect(panel).toContain("handleReject")
    expect(panel).toContain("/api/payments/cancel-transfer")
    expect(panel).toContain("window.confirm")
    expect(panel).toContain("Rechazar")
  })

  it("filtra por estado (todas, pendientes, validadas, activadas, rechazadas)", () => {
    expect(panel).toContain("statusFilter")
    expect(panel).toContain("aria-pressed")
    expect(panel).toContain("Pendientes")
    expect(panel).toContain("Rechazadas")
    // La API acepta el filtro
    expect(api).toContain("VALID_STATUSES")
    expect(api).toContain('searchParams.get("status")')
  })

  it("muestra el importe en CUP (lo que el cliente transfiere) y el USD", () => {
    expect(panel).toContain("priceCUP")
    expect(panel).toContain("CUP")
    expect(panel).toContain("getPlan")
  })

  it("el estado cancelado aparece como Rechazado", () => {
    expect(panel).toContain("cancelled")
    expect(panel).toContain("Rechazado")
  })
})
