/**
 * M3.5.10 — Persistencia atómica de artefactos de evaluación (puro en su
 * contrato; solo `node:fs`, sin BD ni almacenamiento externo).
 *
 * Garantías exigidas por la fase:
 *  - SIN escrituras parciales: se escribe un `.tmp` y se `rename` atómico
 *    al nombre final (rename es atómico en el mismo filesystem de Linux).
 *  - SIN sobrescritura: el nombre incluye timestamp + aleatorio de3 bytes;
 *    el flag `wx` falla si el archivo ya existe (nunca pisa resultados).
 *  - Artefactos independientes por ejecución (runId único por escritura).
 *
 * Incidente M3.5.9: la respuesta200 se perdió porque la validación
 * (excepción) corrió ANTES de persistir. Este store es el paso previo
 * obligatorio de cualquier validación (ver evaluation-pipeline.ts).
 */

import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"

export interface PersistedArtifact {
  path: string
  bytes: number
  runId: string
}

/**
 * Persiste `data` como JSON de forma atómica y con nombre único.
 * Lanza si el directorio no es escribible o si el nombre ya existiera
 * (el llamador debe tratarlo como PERSISTENCE_FAILED y detenerse).
 */
export function persistJsonArtifact(dir: string, kind: string, data: unknown): PersistedArtifact {
  const safeKind = kind.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40) || "artifact"
  fs.mkdirSync(dir, { recursive: true })
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`
  const finalPath = path.join(dir, `${safeKind}-${runId}.json`)
  const tmpPath = `${finalPath}.tmp`
  const json = JSON.stringify(data, null, 1)
  // wx: nunca sobrescribe un resultado anterior
  fs.writeFileSync(tmpPath, json, { flag: "wx" })
  try {
    fs.renameSync(tmpPath, finalPath)
  } catch (e) {
    try { fs.unlinkSync(tmpPath) } catch { /* best-effort: sin artefactos parciales */ }
    throw e
  }
  // Verificación: el artefacto final está completo y legible
  const bytes = fs.statSync(finalPath).size
  if (bytes !== Buffer.byteLength(json)) {
    throw new Error(`Artefacto incompleto tras rename (${bytes} ≠ ${Buffer.byteLength(json)}): ${finalPath}`)
  }
  return { path: finalPath, bytes, runId }
}
