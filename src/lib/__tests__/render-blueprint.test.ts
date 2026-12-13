import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"

/**
 * El blueprint de Render (`render.yaml`) DEBE reflejar el servicio real de
 * producción. Antes declaraba `the-serene-lens` en `ohio` mientras el
 * servicio desplegado es `the-serene-lens-nuevo` en `oregon`: un "Apply
 * Blueprint" habría CREADO un servicio duplicado en otra región en lugar de
 * actualizar el que está en producción.
 *
 * Este test congela esa equivalencia.
 */
const REPO_ROOT = path.resolve(__dirname, "../../..")
const BLUEPRINT = path.join(REPO_ROOT, "render.yaml")

function readBlueprint(): string {
  return fs.readFileSync(BLUEPRINT, "utf8")
}

describe("render.yaml — blueprint alineado con el servicio de producción", () => {
  it("declara el MISMO nombre y región que el servicio desplegado", () => {
    const yaml = readBlueprint()

    expect(yaml).toMatch(/^\s*name:\s*the-serene-lens-nuevo\s*$/m)
    expect(yaml).toMatch(/^\s*region:\s*oregon\s*$/m)

    // No debe quedar el nombre/región antiguos (que creaban un duplicado).
    expect(yaml).not.toMatch(/^\s*name:\s*the-serene-lens\s*$/m)
    expect(yaml).not.toMatch(/^\s*region:\s*ohio\s*$/m)
  })

  it("usa el mismo buildCommand que el servicio real (con prisma generate)", () => {
    const yaml = readBlueprint()

    // El servicio desplegado usa: CI=false npm install && npx prisma generate && npm run build
    expect(yaml).toMatch(/buildCommand:\s*CI=false npm install && npx prisma generate && npm run build/)
    expect(yaml).toMatch(/startCommand:\s*npx next start/)
  })

  it("expone el healthcheck para que Render valide el deploy", () => {
    expect(readBlueprint()).toMatch(/healthCheckPath:\s*\/api\/health/)
  })

  it("declara las variables de pago y métricas que la app espera (sync: false)", () => {
    const yaml = readBlueprint()

    for (const key of [
      "PAYPAL_CLIENT_ID",
      "PAYPAL_CLIENT_SECRET",
      "PAYPAL_API_URL",
      "QVAPAY_APP_ID",
      "QVAPAY_APP_SECRET",
      "NEXT_PUBLIC_POSTHOG_KEY",
      "NEXT_PUBLIC_POSTHOG_HOST",
      "CRON_SECRET"
    ]) {
      expect(yaml).toContain(`- key: ${key}`)
    }

    // Ninguna credencial debe tener un valor literal en el blueprint.
    expect(yaml).not.toMatch(/PAYPAL_CLIENT_ID\s*\n\s*value:/)
    expect(yaml).not.toMatch(/PAYPAL_CLIENT_SECRET\s*\n\s*value:/)
    expect(yaml).not.toMatch(/CRON_SECRET\s*\n\s*value:/)
  })
})
