/**
 * M3.5.15 — Custodia persistente de ejecuciones editoriales.
 *
 * Propósito: que NUNCA se pierda una ejecución importante por usar
 * almacenamiento temporal. La custodia es VERIFICABLE (SHA-256 + manifest),
 * no simplemente asumida.
 *
 * - Almacenamiento por defecto: <repo>/data/editorial-artifacts (gitignored,
 *   fuera de public/, fuera de /tmp). Configurable vía EDITORIAL_CUSTODY_DIR.
 * - Solo `node:fs/path/crypto`: sin red, sin llamadas a proveedores.
 * - Escrituras atómicas (tmp + rename), permisos restrictivos (0700/0600).
 * - Nunca sobrescribe runs existentes ni elimina artefactos (sin auto-delete).
 * - La metadata de proveedor SOLO se registra si existe en la respuesta
 *   original: ausente → null. NUNCA se inventa ni estima.
 * - El hash demuestra integridad de contenido, NO verdad científica.
 *
 * Estados de run en recuperación:
 *  - COMPLETE  : manifest válido + todos los artefactos presentes con hash OK.
 *  - PARTIAL   : artefactos ausentes, manifest incompleto o persistencia
 *                marcada PARTIAL/FAILED (errores registrados).
 *  - CORRUPTED : manifest ilegible, JSON de artefacto ilegible o hash distinto.
 *  - MISSING   : runId sin manifest (run inexistente o inidentificable).
 */

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"

export const PIPELINE_VERSION = "m3.5.16"
export const CUSTODY_ENV_VAR = "EDITORIAL_CUSTODY_DIR"
export const MANIFEST_FILE = "manifest.json"

/** Límites básicos de capacidad (sin eliminación automática jamás). */
export const STORAGE_LIMITS = {
  maxArtifactBytes: 10 * 1024 * 1024, //10MB por artefacto
  maxTotalBytes: 200 * 1024 * 1024, //200MB total
} as const

export class StorageLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StorageLimitError"
  }
}

// ── Seguridad de rutas ────────────────────────────────────────────────────

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/
const KIND_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

/** Identificadores estrictos: sin traversal, sin separadores, sin "..". */
export function validateCustodyId(kind: "runId" | "briefId" | "kind", id: string): string {
  const re = kind === "kind" ? KIND_RE : ID_RE
  if (typeof id !== "string" || !re.test(id) || id.includes("..")) {
    throw new Error(`Identificador inválido (${kind}): se permiten solo [A-Za-z0-9._-] sin ".." ni separadores (recibido: ${JSON.stringify(String(id).slice(0, 40))})`)
  }
  return id
}

/** El directorio por defecto NO debe estar en public/ ni en /tmp. */
export function assertSafeCustodyDir(absDir: string): void {
  const norm = path.normalize(path.resolve(absDir))
  const parts = norm.split(path.sep)
  if (parts.includes("public")) throw new Error(`Custody dir dentro de public/: ${norm} (rutas HTTP públicas)`)
  const tmp = path.resolve(os.tmpdir())
  if (norm === tmp || norm.startsWith(tmp + path.sep)) throw new Error(`Custody dir dentro de ${os.tmpdir()}: el almacenamiento definitivo no puede ser temporal`)
}

export function defaultCustodyDir(): string {
  const fromEnv = process.env[CUSTODY_ENV_VAR]
  const dir = fromEnv ? path.resolve(fromEnv) : path.resolve(process.cwd(), "data", "editorial-artifacts")
  assertSafeCustodyDir(dir) // también valida overrides de env
  return dir
}

// ── Manifest ──────────────────────────────────────────────────────────────

export interface CustodyArtifactEntry {
  kind: string
  file: string
  sha256: string
  bytes: number
}

export interface ProviderMetadata {
  httpStatus: number | null
  latencyMs: number | null
  provider: string | null
  model: string | null
  finishReason: string | null
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
  reasoningTokens: number | null
  systemFingerprint: string | null
  requestId: string | null
}

export type PersistenceState = "COMPLETE" | "PARTIAL" | "FAILED"

export interface CustodyManifest {
  runId: string
  briefId: string
  createdAt: string // UTC ISO
  pipelineVersion: string
  format: string
  platform: string
  model: string
  packetFingerprint: string | null
  finalState: string | null
  providerMetadata: ProviderMetadata
  artifacts: CustodyArtifactEntry[]
  stageTimestamps: Record<string, string>
  persistenceState: PersistenceState
  verificationState: "VERIFIED" | "UNVERIFIED"
  errors: string[]
}

function emptyProviderMetadata(): ProviderMetadata {
  return {
    httpStatus: null, latencyMs: null, provider: null, model: null, finishReason: null,
    promptTokens: null, completionTokens: null, totalTokens: null, reasoningTokens: null,
    systemFingerprint: null, requestId: null,
  }
}

/** Extrae SOLO metadata presente en la respuesta real; ausente → null. */
export function extractProviderMetadata(raw: unknown): ProviderMetadata {
  const meta = emptyProviderMetadata()
  const r = (raw ?? {}) as Record<string, any>
  let body: any = null
  try {
    body = typeof r.bodyText === "string" ? JSON.parse(r.bodyText) : null
  } catch { body = null } // cuerpo ilegible → metadata queda null (no se inventa)
  const usage = r.usage ?? body?.usage ?? null
  meta.httpStatus = typeof r.httpStatus === "number" ? r.httpStatus : null
  meta.latencyMs = typeof r.latencyMs === "number" ? r.latencyMs : null
  meta.model = (typeof r.model === "string" && r.model) || (typeof body?.model === "string" && body.model) || null
  meta.provider = typeof r.provider === "string" ? r.provider : null
  meta.finishReason = typeof body?.choices?.[0]?.finish_reason === "string" ? body.choices[0].finish_reason : null
  meta.promptTokens = typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : null
  meta.completionTokens = typeof usage?.completion_tokens === "number" ? usage.completion_tokens : null
  meta.totalTokens = typeof usage?.total_tokens === "number" ? usage.total_tokens : null
  meta.reasoningTokens = typeof usage?.completion_tokens_details?.reasoning_tokens === "number" ? usage.completion_tokens_details.reasoning_tokens : null
  meta.systemFingerprint = typeof body?.system_fingerprint === "string" ? body.system_fingerprint : null
  meta.requestId = typeof body?.x_groq?.id === "string" ? body.x_groq.id : null
  return meta
}

function sha256Of(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex")
}

function writeManifestAtomic(runDir: string, manifest: CustodyManifest): void {
  const target = path.join(runDir, MANIFEST_FILE)
  const tmp = `${target}.tmp-${crypto.randomBytes(3).toString("hex")}`
  const json = JSON.stringify(manifest, null, 1)
  fs.writeFileSync(tmp, json, { flag: "wx", mode: 0o600 })
  try {
    fs.renameSync(tmp, target)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* best-effort */ }
    throw e
  }
}

// ── Sesión de custodia (escritura) ────────────────────────────────────────

export interface CustodySession {
  runId: string
  briefId: string
  baseDir: string
  runDir: string
}

export interface CustodyIdentity {
  briefId: string
  format: string
  platform: string
  model: string
  packetFingerprint?: string | null
}

export function beginCustodyRun(identity: CustodyIdentity, opts?: { dir?: string; runId?: string }): CustodySession {
  const baseDir = opts?.dir ? path.resolve(opts.dir) : defaultCustodyDir()
  const runId = opts?.runId
    ? validateCustodyId("runId", opts.runId)
    : `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`
  const briefId = validateCustodyId("briefId", identity.briefId)
  const runDir = path.join(baseDir, runId)
  if (path.resolve(runDir) !== path.join(path.resolve(baseDir), runId)) {
    throw new Error("Resolución de ruta insegura para runId")
  }
  fs.mkdirSync(runDir, { recursive: true, mode: 0o700 })
  if (fs.existsSync(path.join(runDir, MANIFEST_FILE))) {
    throw new Error(`runId ya existe (${runId}): nunca se sobrescribe un run anterior`)
  }
  const manifest: CustodyManifest = {
    runId,
    briefId,
    createdAt: new Date().toISOString(),
    pipelineVersion: PIPELINE_VERSION,
    format: identity.format,
    platform: identity.platform,
    model: identity.model,
    packetFingerprint: identity.packetFingerprint ?? null,
    finalState: null,
    providerMetadata: emptyProviderMetadata(),
    artifacts: [],
    stageTimestamps: { created: new Date().toISOString() },
    persistenceState: "PARTIAL",
    verificationState: "UNVERIFIED",
    errors: [],
  }
  writeManifestAtomic(runDir, manifest)
  return { runId, briefId, baseDir, runDir }
}

function readManifest(runDir: string): CustodyManifest {
  return JSON.parse(fs.readFileSync(path.join(runDir, MANIFEST_FILE), "utf8")) as CustodyManifest
}

/** Registra una marca de etapa (trazabilidad de fases). */
export function recordCustodyStage(session: CustodySession, stage: string): void {
  validateCustodyId("kind", stage.replace(/[^a-z0-9-]/gi, "-").toLowerCase())
  const manifest = readManifest(session.runDir)
  manifest.stageTimestamps[stage] = new Date().toISOString()
  writeManifestAtomic(session.runDir, manifest)
}

/**
 * Persiste un artefacto JSON en el run con hash SHA-256 y actualiza el
 * manifest de forma atómica. Nunca sobrescribe un kind ya escrito.
 * Límite de storage: marca la persistencia como FAILED y lanza (sin borrar nada).
 */
export function custodyWrite(
  session: CustodySession,
  kind: string,
  data: unknown,
  opts?: { providerRaw?: boolean; limits?: Partial<typeof STORAGE_LIMITS> }
): { path: string; sha256: string; bytes: number } {
  const k = validateCustodyId("kind", kind)
  const limits: typeof STORAGE_LIMITS = { ...STORAGE_LIMITS, ...(opts?.limits ?? {}) }
  const manifest = readManifest(session.runDir)
  if (manifest.artifacts.some((a) => a.kind === k)) {
    throw new Error(`Artefacto "${k}" ya existe en ${session.runId}: no se sobrescribe`)
  }
  const file = `${k}.json`
  const finalPath = path.join(session.runDir, file)
  const json = JSON.stringify(data, null, 1)
  const bytes = Buffer.byteLength(json, "utf8")

  //── límites de capacidad (nunca se borra nada; se reporta y se lanza) ──
  if (bytes > limits.maxArtifactBytes) {
    markFailed(session, `storage limit: artefacto "${k}" excede ${limits.maxArtifactBytes} bytes (${bytes})`)
    throw new StorageLimitError(`Storage limit: artefacto "${k}" con ${bytes} bytes > máximo ${limits.maxArtifactBytes}`)
  }
  const usage = custodyStorageUsage(session.baseDir)
  if (usage.totalBytes + bytes > limits.maxTotalBytes) {
    markFailed(session, `storage limit: total ${usage.totalBytes}+${bytes} excedería ${limits.maxTotalBytes} bytes`)
    throw new StorageLimitError(`Storage limit: almacenamiento total excedería ${limits.maxTotalBytes} bytes`)
  }

  //── escritura atómica del artefacto ──
  const tmp = `${finalPath}.tmp-${crypto.randomBytes(3).toString("hex")}`
  try {
    fs.writeFileSync(tmp, json, { flag: "wx", mode: 0o600 })
    const stat = fs.statSync(tmp)
    if (stat.size !== bytes) throw new Error(`Escritura incompleta (${stat.size} ≠ ${bytes})`)
    fs.renameSync(tmp, finalPath)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* best-effort */ }
    markFailed(session, `escritura fallida de "${k}": ${errMsg(e)}`)
    throw e
  }

  //── manifest: inventario + hash + metadata real de proveedor (si aplica) ──
  manifest.artifacts.push({ kind: k, file, sha256: sha256Of(json), bytes })
  manifest.stageTimestamps[`${k}-persisted`] = new Date().toISOString()
  if (k === "raw-response" && opts?.providerRaw !== false) {
    manifest.providerMetadata = extractProviderMetadata(data)
  }
  writeManifestAtomic(session.runDir, manifest)
  return { path: finalPath, sha256: sha256Of(json), bytes }
}

function markFailed(session: CustodySession, message: string): void {
  try {
    const manifest = readManifest(session.runDir)
    manifest.errors.push(message)
    manifest.persistenceState = "FAILED"
    writeManifestAtomic(session.runDir, manifest)
  } catch { /* si ni siquiera el manifest escribeible, el error original se propaga */ }
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Finaliza el run: estado de persistencia + verificación inmediata. */
export function finalizeCustodyRun(session: CustodySession, opts?: { finalState?: string; required?: string[] }): CustodyManifest {
  const manifest = readManifest(session.runDir)
  if (opts?.finalState) manifest.finalState = opts.finalState
  const required = opts?.required ?? ["raw-response"]
  if (manifest.persistenceState !== "FAILED") {
    const missing = required.filter((r) => !manifest.artifacts.some((a) => a.kind === r))
    if (missing.length > 0) {
      manifest.persistenceState = "PARTIAL"
      manifest.errors.push(`artefactos requeridos ausentes: ${missing.join(", ")}`)
    } else {
      manifest.persistenceState = "COMPLETE"
    }
  }
  // persistir el estado ANTES de verificar (verificación lee el disco)
  writeManifestAtomic(session.runDir, manifest)
  const verification = verifyCustodyRun(session.runId, session.baseDir)
  const fresh = readManifest(session.runDir)
  fresh.verificationState = verification.state === "COMPLETE" ? "VERIFIED" : "UNVERIFIED"
  writeManifestAtomic(session.runDir, fresh)
  return fresh
}

// ── Recuperación (offline, solo lectura) ──────────────────────────────────

export type CustodyRunState = "COMPLETE" | "PARTIAL" | "CORRUPTED" | "MISSING"

export interface CustodyRunSummary {
  runId: string
  briefId: string | null
  createdAt: string | null
  persistenceState: string | null
  artifactCount: number
  manifestError?: string
}

export interface ArtifactVerification {
  kind: string
  file: string
  present: boolean
  parseOk: boolean | null
  hashOk: boolean | null
  bytes: number
  expectedBytes: number
}

export interface CustodyVerification {
  state: CustodyRunState
  issues: string[]
  manifest: CustodyManifest | null
  artifacts: ArtifactVerification[]
}

function baseDirOf(explicit?: string): string {
  return explicit ? path.resolve(explicit) : defaultCustodyDir()
}

/** Lista runs (lectura de manifests; runs ilegibles se reportan). */
export function listCustodyRuns(baseDir?: string): CustodyRunSummary[] {
  const dir = baseDirOf(baseDir)
  if (!fs.existsSync(dir)) return []
  const out: CustodyRunSummary[] = []
  for (const entry of fs.readdirSync(dir).sort()) {
    if (entry.startsWith(".")) continue
    const runDir = path.join(dir, entry)
    if (!fs.statSync(runDir).isDirectory()) continue
    try {
      const m = JSON.parse(fs.readFileSync(path.join(runDir, MANIFEST_FILE), "utf8")) as CustodyManifest
      out.push({ runId: m.runId ?? entry, briefId: m.briefId ?? null, createdAt: m.createdAt ?? null, persistenceState: m.persistenceState ?? null, artifactCount: (m.artifacts ?? []).length })
    } catch (e) {
      out.push({ runId: entry, briefId: null, createdAt: null, persistenceState: null, artifactCount: 0, manifestError: errMsg(e) })
    }
  }
  return out
}

export function findCustodyRunsByBrief(briefId: string, baseDir?: string): CustodyRunSummary[] {
  const id = validateCustodyId("briefId", briefId)
  return listCustodyRuns(baseDir).filter((r) => r.briefId === id)
}

const REQUIRED_MANIFEST_FIELDS = ["runId", "briefId", "createdAt", "pipelineVersion", "artifacts"] as const

/** Verifica integridad de un run: hashes, presencia, manifest completo. */
export function verifyCustodyRun(runId: string, baseDir?: string): CustodyVerification {
  const id = validateCustodyId("runId", runId)
  const dir = baseDirOf(baseDir)
  const runDir = path.join(dir, id)
  const issues: string[] = []
  if (!fs.existsSync(path.join(runDir, MANIFEST_FILE))) {
    return { state: "MISSING", issues: [`manifest ausente para runId ${id} (run inexistente o inidentificable)`], manifest: null, artifacts: [] }
  }
  let manifest: CustodyManifest
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(runDir, MANIFEST_FILE), "utf8")) as CustodyManifest
  } catch (e) {
    return { state: "CORRUPTED", issues: [`manifest ilegible: ${errMsg(e)}`], manifest: null, artifacts: [] }
  }
  let corrupted = false
  let partial = false
  for (const field of REQUIRED_MANIFEST_FIELDS) {
    if ((manifest as any)[field] === undefined || (manifest as any)[field] === null) {
      issues.push(`manifest incompleto: falta "${field}"`)
      partial = true
    }
  }
  if (manifest.persistenceState === "PARTIAL" || manifest.persistenceState === "FAILED") {
    issues.push(`persistencia marcada ${manifest.persistenceState}`)
    partial = true
  }
  if (Array.isArray(manifest.errors)) for (const err of manifest.errors) issues.push(`error registrado: ${err}`)

  const artifacts: ArtifactVerification[] = []
  const seenFiles = new Set<string>()
  for (const a of Array.isArray(manifest.artifacts) ? manifest.artifacts : []) {
    const file = path.join(runDir, a.file)
    seenFiles.add(a.file)
    if (!fs.existsSync(file)) {
      artifacts.push({ kind: a.kind, file: a.file, present: false, parseOk: null, hashOk: null, bytes: 0, expectedBytes: a.bytes })
      issues.push(`artefacto ausente: ${a.kind} (${a.file})`)
      partial = true
      continue
    }
    let content = ""
    let readOk = true
    try { content = fs.readFileSync(file, "utf8") } catch (e) { readOk = false; issues.push(`lectura fallida de ${a.file}: ${errMsg(e)}`) }
    let parseOk: boolean | null = null
    if (readOk) {
      try { JSON.parse(content); parseOk = true } catch { parseOk = false; issues.push(`artefacto ilegible (JSON corrupto): ${a.file}`); corrupted = true }
    }
    const hashOk = readOk && sha256Of(content) === a.sha256
    if (readOk && !hashOk) { issues.push(`hash SHA-256 NO coincide: ${a.file} (contenido alterado o truncado)`); corrupted = true }
    const bytes = Buffer.byteLength(content, "utf8")
    if (readOk && bytes !== a.bytes) { issues.push(`tamaño difiere del manifest: ${a.file} (${bytes} ≠ ${a.bytes})`); corrupted = true }
    artifacts.push({ kind: a.kind, file: a.file, present: true, parseOk, hashOk, bytes, expectedBytes: a.bytes })
  }
  // artefactos huérfanos (tmp de interrupción u otros ficheros)
  for (const f of fs.readdirSync(runDir)) {
    if (f === MANIFEST_FILE || seenFiles.has(f)) continue
    if (f.includes(".tmp")) { issues.push(`escritura interrumpida detectada: temporal huérfano ${f}`); partial = true }
    else { issues.push(`archivo no inventariado en el run: ${f}`); partial = true } // M3.5.16: nunca COMPLETE con ficheros sin registrar
  }

  const state: CustodyRunState = corrupted ? "CORRUPTED" : partial ? "PARTIAL" : "COMPLETE"
  return { state, issues, manifest, artifacts }
}

/** Recupera un run completo (verificación + manifest + rutas). */
export function getCustodyRun(runId: string, baseDir?: string): CustodyVerification & { runDir: string } {
  const id = validateCustodyId("runId", runId)
  const dir = baseDirOf(baseDir)
  return { ...verifyCustodyRun(id, dir), runDir: path.join(dir, id) }
}

/**
 * M3.5.16 — Abre un run EXISTENTE para añadir artefactos DIFERENCIADOS
 * (p. ej. `evaluation-reeval` de una reevaluación offline con validators
 * posteriores) sin sobrescribir jamás la evaluación original. El manifest se
 * mantiene como fuente de verdad (inventario con hashes de ambos).
 */
export function openCustodyRun(runId: string, baseDir?: string): CustodySession {
  const id = validateCustodyId("runId", runId)
  const dir = baseDirOf(baseDir)
  const runDir = path.join(dir, id)
  const manifestPath = path.join(runDir, MANIFEST_FILE)
  if (!fs.existsSync(manifestPath)) throw new Error(`Run inexistente: ${id}`)
  let manifest: CustodyManifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as CustodyManifest
  } catch (e) {
    throw new Error(`Manifest ilegible para ${id}: ${errMsg(e)}`)
  }
  if (!manifest.briefId || !manifest.runId) throw new Error(`Manifest incompleto para ${id}: sin runId/briefId (no se puede abrir)`)
  return { runId: manifest.runId, briefId: String(manifest.briefId), baseDir: dir, runDir }
}

/** Lee un artefacto como DATO (no se ejecuta). Lanza si está ausente/corrupto. */
export function readCustodyArtifact(runId: string, kind: string, baseDir?: string): unknown {
  const id = validateCustodyId("runId", runId)
  const k = validateCustodyId("kind", kind)
  const verification = verifyCustodyRun(id, baseDir)
  if (verification.state === "MISSING") throw new Error(`Run no encontrado: ${id}`)
  const entry = verification.artifacts.find((a) => a.kind === k)
  if (!entry) throw new Error(`Artefacto "${k}" no inventariado en ${id}`)
  if (!entry.present) throw new Error(`Artefacto ausente: ${k} en ${id}`)
  if (entry.hashOk === false || entry.parseOk === false) throw new Error(`Artefacto corrupto: ${k} en ${id} (verificación fallida)`)
  const file = path.join(baseDirOf(baseDir), id, entry.file)
  return JSON.parse(fs.readFileSync(file, "utf8"))
}

// ── Uso de storage (reporte; sin eliminación automática) ─────────────────

export interface CustodyStorageUsage {
  baseDir: string
  runCount: number
  totalBytes: number
  limitBytes: number
  overLimit: boolean
}

export function custodyStorageUsage(baseDir?: string): CustodyStorageUsage {
  const dir = baseDirOf(baseDir)
  let totalBytes = 0
  let runCount = 0
  if (fs.existsSync(dir)) {
    for (const entry of fs.readdirSync(dir)) {
      const runDir = path.join(dir, entry)
      if (!fs.statSync(runDir).isDirectory()) continue
      runCount++
      for (const f of fs.readdirSync(runDir)) {
        try { totalBytes += fs.statSync(path.join(runDir, f)).size } catch { /* fichero volado: se ignora aquí; verifyCustodyRun lo reporta */ }
      }
    }
  }
  return { baseDir: dir, runCount, totalBytes, limitBytes: STORAGE_LIMITS.maxTotalBytes, overLimit: totalBytes >= STORAGE_LIMITS.maxTotalBytes }
}
