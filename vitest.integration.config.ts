import { defineConfig } from "vitest/config"
import path from "path"

/**
 * M3.5.21-PG-GATE3 — Configuración de pruebas de integración PostgreSQL reales.
 * Los ficheros con extensión .itest.ts NO coinciden con el patrón unitario
 * terminado en .test.ts → la suite unitaria existente queda intacta.
 *
 * Requiere DATABASE_URL exportada explícitamente apuntando a staging
 * (127.0.0.1:5433/growth_engine_staging); el harness la valida y ABORTA si
 * no coincide exactamente. Sin ella, ningún test conecta a ninguna parte.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.itest.ts"],
    exclude: ["node_modules", ".next"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    testTimeout: 30000,
    hookTimeout: 30000,
  },
})
