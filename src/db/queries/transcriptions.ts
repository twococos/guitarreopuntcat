import "server-only"
import { createHash } from "node:crypto"
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm"
import { db, schema } from "@/db/client"
import type { TranscriptionJob, TranscriptionWorker } from "@/db/schema"
import type { AnalysisCompact, EnqueueJob, JobStats, WorkerDeviceInfo } from "@/lib/schemas/transcriber"
import type { z } from "zod"
import type { proposalResultSchema } from "@/lib/schemas/transcriber"
import { cleanupContent } from "@/lib/importers/cleanupContent"
import { normalizeSectionTitles } from "@/lib/importers/normalizeSections"
import { youtubeVideoId } from "@/lib/youtube"
import { compareVersions, generateWorkerToken, hashWorkerToken } from "@/lib/transcriber/auth.server"
import { findExistingSongByArtistTitle } from "./proposals"
import { generateSlugsForNewSong } from "./songs"
import { getAutoUpdate, getQueueOrder, type QueueOrder } from "./settings"
import { SONG_STATE } from "@/lib/songKind"
import { syncAnalysis, type SyncQuality } from "@/lib/transcriber/sync"
import { chordSourcesForClaim, saveChordSources } from "./chordSources"

/**
 * Cua de transcripcions (vegeu docs/api_worker.md del repo transcriptor).
 *
 * Tot és síncron (better-sqlite3) i corre en un sol procés: una transacció és
 * suficient perquè dos workers no agafin mai la mateixa feina. Les dates es
 * guarden com `datetime('now')` de SQLite ("YYYY-MM-DD HH:MM:SS", UTC) perquè
 * es puguin comparar com a text.
 */

export const LEASE_SECONDS = 600
export const MAX_ATTEMPTS = 3
/** Espera abans del primer reintent; es dobla a cada intent (1 h, 2 h, 4 h…). */
const RETRY_BASE_SECONDS = 3600

const NOW = sql`datetime('now')`
const ACTIVE_STATUSES: TranscriptionJob["status"][] = ["queued", "running"]

type ProposalResult = z.infer<typeof proposalResultSchema>

// ─── Lease ──────────────────────────────────────────────────

/**
 * Les feines amb el lease caducat tornen a la cua (o fallen si ja s'han
 * esgotat els intents). El worker ha deixat d'enviar heartbeats: s'ha penjat,
 * s'ha quedat sense xarxa o s'ha apagat. L'intent (comptat en el claim) es
 * manté, perquè una cançó que fa petar el worker (p. ex. sense memòria) no el
 * bloquegi indefinidament.
 * Es crida en cada claim i en cada consulta de l'admin: no cal cap temporitzador.
 */
export function expireLeases(): void {
  db.run(sql`
    UPDATE transcription_jobs
    SET status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'failed' ELSE 'queued' END,
        finished_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN datetime('now') ELSE NULL END,
        worker_id = NULL,
        lease_until = NULL,
        started_at = NULL,
        error = 'El worker ha deixat de respondre'
    WHERE status = 'running' AND lease_until < datetime('now')
  `)
}

// ─── Ordre de la cua ────────────────────────────────────────

/** Feines en cua que ja es poden agafar (sense `not_before` o ja passat). */
const availableNow = or(isNull(schema.transcriptionJobs.notBefore), lte(schema.transcriptionJobs.notBefore, NOW))

/** L'ordre en què els workers agafen les feines. El llistat de l'admin fa servir el mateix. */
function queueOrderBy(order: QueueOrder) {
  return [
    desc(schema.transcriptionJobs.priority),
    order === "lifo" ? desc(schema.transcriptionJobs.id) : asc(schema.transcriptionJobs.id),
  ] as const
}

/** Torna a la cua una feina que un worker havia agafat, sense que l'intent compti. */
const releasedToQueue = {
  status: "queued" as const,
  attempts: sql`max(${schema.transcriptionJobs.attempts} - 1, 0)`,
  workerId: null,
  leaseUntil: null,
  startedAt: null,
}

// ─── Worker: claim / heartbeat / result / fail ───────────────

export interface ClaimedJob {
  id: number
  mode: "new" | "analyze" | "update"
  source_url: string
  title: string | null
  artist: string | null
  language: string | null
  lyrics_text: string | null
  song_content: string | null
  // Fonts d'acords (src/db/queries/chordSources.ts): URL afegides a mà, que s'han de baixar
  // sempre, i URL descartades, que no s'han de fer servir mai
  chord_source_urls: string[]
  chord_source_blocked: string[]
  // El content de la cançó l'ha escrit o editat una persona (no és el `transcriber_content` de
  // l'anàlisi): també vota com a font d'acords. false sense cançó.
  song_content_human: boolean
  lease_seconds: number
  // Només en mode `update`: l'anàlisi que s'actualitza, amb quina versió es va fer i les seves
  // dades crues (base64; null si encara no en té i s'ha de refer sencera)
  song_id?: number
  analysis?: AnalysisCompact | null
  analysis_app_version?: string | null
  raw?: string | null
}

// ─── Versions de les anàlisis (feines `update`) ──────────────

/** Les actualitzacions passen darrere de tota la resta de la cua. */
export const UPDATE_PRIORITY = -10
/** Un worker compta per decidir la versió més nova si s'ha vist en aquests dies. */
const ACTIVE_WORKER_DAYS = 30
/** Feines en cua que es miren en cada claim (les `update` d'una versió massa nova se salten). */
const CLAIM_SCAN = 200

/**
 * La versió d'anàlisi més nova entre els workers actius vistos fa poc: l'última versió del
 * transcriptor que ha canviat el resultat (versions.py). null si cap worker n'informa (< 0.1.9).
 */
export function latestAnalysisVersion(): string | null {
  const rows = db
    .select({ v: schema.transcriptionWorkers.analysisVersion })
    .from(schema.transcriptionWorkers)
    .where(
      and(
        eq(schema.transcriptionWorkers.active, 1),
        isNotNull(schema.transcriptionWorkers.analysisVersion),
        sql`${schema.transcriptionWorkers.lastSeenAt} >= datetime('now', ${`-${ACTIVE_WORKER_DAYS} days`})`,
      ),
    )
    .all()
  let max: string | null = null
  for (const r of rows) {
    if (r.v && (!max || compareVersions(r.v, max) > 0)) max = r.v
  }
  return max
}

/**
 * Anàlisis vigents (del vídeo actual de la cançó) fetes amb una versió anterior a `version`, de la
 * més antiga a la més nova. Una anàlisi sense versió compta com la més antiga.
 */
function outdatedAnalyses(version: string): { songId: number; appVersion: string | null }[] {
  const rows = db
    .select({
      songId: schema.songAnalyses.songId,
      appVersion: schema.songAnalyses.appVersion,
      youtubeId: schema.songAnalyses.youtubeId,
      youtubeUrl: schema.songs.youtubeUrl,
    })
    .from(schema.songAnalyses)
    .innerJoin(schema.songs, eq(schema.songs.id, schema.songAnalyses.songId))
    .all()
  return rows
    .filter((r) => {
      const videoId = r.youtubeUrl ? youtubeVideoId(r.youtubeUrl) : null
      return videoId && (!r.youtubeId || r.youtubeId === videoId) && compareVersions(r.appVersion ?? "0", version) < 0
    })
    .sort((a, b) => compareVersions(a.appVersion ?? "0", b.appVersion ?? "0") || a.songId - b.songId)
    .map(({ songId, appVersion }) => ({ songId, appVersion }))
}

/** Encua una feina `update` per a la cançó si té anàlisi, vídeo i cap feina activa. Retorna l'id. */
function insertUpdateJob(songId: number, userId: number | null): number | null {
  const song = db
    .select({ title: schema.songs.title, artist: schema.songs.artist, language: schema.songs.language,
              youtubeUrl: schema.songs.youtubeUrl })
    .from(schema.songs)
    .innerJoin(schema.songAnalyses, eq(schema.songAnalyses.songId, schema.songs.id))
    .where(eq(schema.songs.id, songId))
    .get()
  if (!song?.youtubeUrl || !youtubeVideoId(song.youtubeUrl) || hasActiveJobForSong(songId)) return null
  const r = db
    .insert(schema.transcriptionJobs)
    .values({
      mode: "update",
      sourceUrl: song.youtubeUrl,
      title: song.title,
      artist: song.artist,
      language: song.language,
      songId,
      priority: UPDATE_PRIORITY,
      createdBy: userId,
    })
    .run()
  return Number(r.lastInsertRowid)
}

/** Si la cançó es pot tornar a analitzar (`update`: té anàlisi i vídeo) i si ja té una feina activa. */
export function songUpdateState(songId: number): { can_update: boolean; active_job: boolean } {
  const song = db
    .select({ youtubeUrl: schema.songs.youtubeUrl })
    .from(schema.songs)
    .innerJoin(schema.songAnalyses, eq(schema.songAnalyses.songId, schema.songs.id))
    .where(eq(schema.songs.id, songId))
    .get()
  return {
    can_update: !!song?.youtubeUrl && !!youtubeVideoId(song.youtubeUrl),
    active_job: hasActiveJobForSong(songId),
  }
}

/**
 * Encua `update` per a aquestes cançons (encara que no estiguin desactualitzades: «torna-la a
 * fer») o per a totes les desactualitzades (`"all"`). Retorna quantes s'han encuat.
 */
export function enqueueUpdates(songIds: number[] | "all", userId: number): number {
  const target = latestAnalysisVersion()
  const ids = songIds === "all" ? (target ? outdatedAnalyses(target).map((o) => o.songId) : []) : songIds
  return db.transaction(() => ids.filter((id) => insertUpdateJob(id, userId) !== null).length)
}

/** Resum per a l'admin: versió més nova, anàlisis desactualitzades (per versió) i interruptor. */
export function updatesSummary() {
  const target = latestAnalysisVersion()
  const outdated = target ? outdatedAnalyses(target) : []
  const byVersion: Record<string, number> = {}
  for (const o of outdated) byVersion[o.appVersion ?? "?"] = (byVersion[o.appVersion ?? "?"] ?? 0) + 1
  const active = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.transcriptionJobs)
    .where(and(eq(schema.transcriptionJobs.mode, "update"), inArray(schema.transcriptionJobs.status, ACTIVE_STATUSES)))
    .get()
  return { target, outdated: outdated.length, by_version: byVersion, active: active?.n ?? 0, auto: getAutoUpdate() }
}

/** Si una versió d'anàlisi `version` deixa la cançó desactualitzada (per a la llista de l'admin). */
export function isOutdatedVersion(appVersion: string | null, version: string | null): boolean {
  return !!version && compareVersions(appVersion ?? "0", version) < 0
}

export function claimJob(
  worker: TranscriptionWorker,
  info: { appVersion: string; analysisVersion?: string; device: WorkerDeviceInfo },
): ClaimedJob | null {
  return db.transaction((tx) => {
    tx.update(schema.transcriptionWorkers)
      .set({
        lastSeenAt: NOW,
        appVersion: info.appVersion,
        analysisVersion: info.analysisVersion ?? null,
        deviceInfo: info.device,
      })
      .where(eq(schema.transcriptionWorkers.id, worker.id))
      .run()

    expireLeases()

    // Una feina `update` només la pot fer un worker que la sàpiga fer (≥ 0.1.9) i que no tingui una
    // versió d'anàlisi més antiga que la de la cançó (la faria tornar enrere)
    const canUpdate = (songId: number | null): boolean => {
      if (!info.analysisVersion || songId === null) return false
      const a = tx
        .select({ v: schema.songAnalyses.appVersion })
        .from(schema.songAnalyses)
        .where(eq(schema.songAnalyses.songId, songId))
        .get()
      return compareVersions(info.analysisVersion, a?.v ?? "0") >= 0
    }

    let job =
      tx
        .select()
        .from(schema.transcriptionJobs)
        .where(and(eq(schema.transcriptionJobs.status, "queued"), availableNow))
        .orderBy(...queueOrderBy(getQueueOrder()))
        .limit(CLAIM_SCAN)
        .all()
        .find((j) => j.mode !== "update" || canUpdate(j.songId)) ?? null

    // Cua buida i actualització automàtica: la cançó desactualitzada més antiga que aquest worker pot millorar
    if (!job && info.analysisVersion && getAutoUpdate()) {
      for (const o of outdatedAnalyses(info.analysisVersion)) {
        const id = insertUpdateJob(o.songId, null)
        if (id !== null) {
          job = tx.select().from(schema.transcriptionJobs).where(eq(schema.transcriptionJobs.id, id)).get() ?? null
          break
        }
      }
    }
    if (!job) return null

    // Cada assignació a un worker compta com a intent (un alliberament el retorna)
    tx.update(schema.transcriptionJobs)
      .set({
        status: "running",
        attempts: sql`${schema.transcriptionJobs.attempts} + 1`,
        workerId: worker.id,
        leaseUntil: sql`datetime('now', ${`+${LEASE_SECONDS} seconds`})`,
        startedAt: NOW,
      })
      .where(eq(schema.transcriptionJobs.id, job.id))
      .run()

    let songContent: string | null = null
    let contentHuman = false
    let chordSources: { urls: string[]; blocked: string[] } = { urls: [], blocked: [] }
    if (job.songId) {
      const song = tx
        .select({ content: schema.songs.content, transcriberContent: schema.songAnalyses.transcriberContent })
        .from(schema.songs)
        .leftJoin(schema.songAnalyses, eq(schema.songAnalyses.songId, schema.songs.id))
        .where(eq(schema.songs.id, job.songId))
        .get()
      songContent = song?.content ?? null
      contentHuman = songContent !== null && songContent !== (song?.transcriberContent ?? null)
      chordSources = chordSourcesForClaim(tx, job.songId)
    }

    const claimed: ClaimedJob = {
      id: job.id,
      mode: job.mode,
      source_url: job.sourceUrl,
      title: job.title,
      artist: job.artist,
      language: job.language,
      lyrics_text: job.lyricsText,
      song_content: songContent,
      chord_source_urls: chordSources.urls,
      chord_source_blocked: chordSources.blocked,
      song_content_human: contentHuman,
      lease_seconds: LEASE_SECONDS,
    }
    if (job.mode === "update" && job.songId) {
      const current = tx
        .select({ analysis: schema.songAnalyses.analysis, appVersion: schema.songAnalyses.appVersion })
        .from(schema.songAnalyses)
        .where(eq(schema.songAnalyses.songId, job.songId))
        .get()
      const raw = tx
        .select({ data: schema.songAnalysisRaw.data })
        .from(schema.songAnalysisRaw)
        .where(eq(schema.songAnalysisRaw.songId, job.songId))
        .get()
      claimed.song_id = job.songId
      claimed.analysis = current?.analysis ?? null
      claimed.analysis_app_version = current?.appVersion ?? null
      claimed.raw = raw ? Buffer.from(raw.data).toString("base64") : null
    }
    return claimed
  })
}

// ─── Depurador del transcriptor (tx depura) ─────────────────

export interface DebugSongRow {
  id: number
  title: string
  artist: string
  app_version: string | null
  analyzed_at: string | null
  has_trace: boolean
  trace_app_version: string | null
}

/**
 * Depurador de l'admin: cançons amb anàlisi, de la més recent a la més antiga (filtre opcional per
 * títol, artista o id), i si tenen la traça del postprocés.
 */
export function listDebugSongs(q: string, limit: number): DebugSongRow[] {
  const text = q.trim()
  const filtre = text
    ? or(sql`${schema.songs.title} LIKE ${`%${text}%`}`, sql`${schema.songs.artist} LIKE ${`%${text}%`}`,
         /^\d+$/.test(text) ? eq(schema.songs.id, Number(text)) : undefined)
    : undefined
  return db
    .select({
      id: schema.songs.id,
      title: schema.songs.title,
      artist: schema.songs.artist,
      app_version: schema.songAnalyses.appVersion,
      analyzed_at: schema.songAnalyses.createdAt,
      has_trace: sql<number>`${schema.songAnalysisTraces.songId} IS NOT NULL`,
      trace_app_version: schema.songAnalysisTraces.appVersion,
    })
    .from(schema.songs)
    .innerJoin(schema.songAnalyses, eq(schema.songAnalyses.songId, schema.songs.id))
    .leftJoin(schema.songAnalysisTraces, eq(schema.songAnalysisTraces.songId, schema.songs.id))
    .where(filtre)
    .orderBy(desc(schema.songAnalyses.createdAt), desc(schema.songs.id))
    .limit(limit)
    .all()
    .map((r) => ({ ...r, has_trace: !!r.has_trace }))
}

/**
 * Depurador de l'admin: la cançó, l'anàlisi vigent (format compacte), el content que hi va escriure
 * el transcriptor i la traça (gzip, tal com la va pujar el worker). null si no té anàlisi.
 */
export function debugSong(songId: number) {
  const row = db
    .select({
      song: schema.songs,
      analysis: schema.songAnalyses.analysis,
      appVersion: schema.songAnalyses.appVersion,
      transcriberContent: schema.songAnalyses.transcriberContent,
      analyzedAt: schema.songAnalyses.createdAt,
    })
    .from(schema.songs)
    .innerJoin(schema.songAnalyses, eq(schema.songAnalyses.songId, schema.songs.id))
    .where(eq(schema.songs.id, songId))
    .get()
  if (!row) return null
  const trace = db
    .select({ data: schema.songAnalysisTraces.data, appVersion: schema.songAnalysisTraces.appVersion,
              createdAt: schema.songAnalysisTraces.createdAt })
    .from(schema.songAnalysisTraces)
    .where(eq(schema.songAnalysisTraces.songId, songId))
    .get()
  const s = row.song
  return {
    song: {
      id: s.id,
      title: s.title,
      artist: s.artist,
      key: s.key,
      capo: s.capo ?? 0,
      content: s.content,
      // Com al claim: si el content ja no és el que hi va escriure el transcriptor, l'ha editat una persona
      content_human: s.content !== (row.transcriberContent ?? null),
      youtube_url: s.youtubeUrl,
    },
    analysis: row.analysis,
    analysis_app_version: row.appVersion,
    analyzed_at: row.analyzedAt,
    transcriber_content: row.transcriberContent,
    trace_gz: trace ? Buffer.from(trace.data) : null,
    trace_app_version: trace?.appVersion ?? null,
    trace_created_at: trace?.createdAt ?? null,
    ...songUpdateState(songId),
  }
}

/**
 * «Reprocessa» del depurador: encua una feina `update` de la cançó al principi de la cua, perquè el
 * worker que la faci en pugi la traça.
 */
export function enqueueDebugUpdate(songId: number, userId: number): "queued" | "active" | "unavailable" {
  if (hasActiveJobForSong(songId)) return "active"
  const id = insertUpdateJob(songId, userId)
  if (id === null) return "unavailable"
  jobAction(id, "top")
  return "queued"
}

/** La feina, si és en curs i d'aquest worker. Si no, el worker l'ha de deixar córrer. */
function ownedRunningJob(workerId: number, jobId: number): TranscriptionJob | null {
  return (
    db
      .select()
      .from(schema.transcriptionJobs)
      .where(
        and(
          eq(schema.transcriptionJobs.id, jobId),
          eq(schema.transcriptionJobs.workerId, workerId),
          eq(schema.transcriptionJobs.status, "running"),
        ),
      )
      .get() ?? null
  )
}

export function heartbeatJob(workerId: number, jobId: number): boolean {
  const result = db
    .update(schema.transcriptionJobs)
    .set({ leaseUntil: sql`datetime('now', ${`+${LEASE_SECONDS} seconds`})` })
    .where(
      and(
        eq(schema.transcriptionJobs.id, jobId),
        eq(schema.transcriptionJobs.workerId, workerId),
        eq(schema.transcriptionJobs.status, "running"),
      ),
    )
    .run()
  db.update(schema.transcriptionWorkers)
    .set({ lastSeenAt: NOW })
    .where(eq(schema.transcriptionWorkers.id, workerId))
    .run()
  return result.changes > 0
}

export type CompleteResult =
  | { status: "lost" }
  | { status: "duplicate"; songId: number }
  // proposalId es manté (sempre null) per compatibilitat amb el protocol del worker
  | { status: "ok"; songId: number; proposalId: null }

function songMetrics(analysis: AnalysisCompact): { bpm: number | null; timeSignature: string | null } {
  if (!analysis.tempo || analysis.tempo.bpm <= 0) return { bpm: null, timeSignature: null }
  const [n, d] = analysis.tempo.time_signature
  return { bpm: Math.round(analysis.tempo.bpm), timeSignature: `${n}/${d}` }
}

function analysisRow(songId: number, jobId: number, analysis: AnalysisCompact, worker: TranscriptionWorker) {
  return {
    songId,
    jobId,
    youtubeId: analysis.source.youtube_id ?? null,
    durationS: analysis.source.duration_s,
    formatVersion: analysis.v,
    appVersion: worker.appVersion,
    device: analysis.models.device ?? worker.deviceInfo?.type ?? null,
    lyricsSource: analysis.lyrics_source,
    analysis,
    // Anàlisi nova: la qualitat es tornarà a calcular quan es demani
    syncQuality: null,
    syncHash: null,
    createdAt: NOW,
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Dades crues de l'anàlisi vigent: les noves substitueixen les velles; sense, s'esborren. */
function saveRaw(tx: Tx, songId: number, raw: Buffer | null, worker: TranscriptionWorker): void {
  if (!raw) {
    tx.delete(schema.songAnalysisRaw).where(eq(schema.songAnalysisRaw.songId, songId)).run()
    return
  }
  const row = { songId, appVersion: worker.appVersion, data: raw, size: raw.length, createdAt: NOW }
  tx.insert(schema.songAnalysisRaw)
    .values(row)
    .onConflictDoUpdate({ target: schema.songAnalysisRaw.songId, set: row })
    .run()
}

/** Traça del postprocés per al depurador. Sense traça (worker antic), la de l'anàlisi anterior ja no serveix. */
function saveTrace(tx: Tx, songId: number, trace: Buffer | null, worker: TranscriptionWorker): void {
  if (!trace) {
    tx.delete(schema.songAnalysisTraces).where(eq(schema.songAnalysisTraces.songId, songId)).run()
    return
  }
  const row = { songId, appVersion: worker.appVersion, data: trace, size: trace.length, createdAt: NOW }
  tx.insert(schema.songAnalysisTraces)
    .values(row)
    .onConflictDoUpdate({ target: schema.songAnalysisTraces.songId, set: row })
    .run()
}

function transcriberContentOf(proposal: ProposalResult): string {
  return cleanupContent(normalizeSectionTitles(proposal.content))
}

/**
 * Feina `update`: si la cançó encara té el content que hi va escriure el transcriptor (ningú no
 * l'ha editat) i el mateix capo, el substitueix pel de la versió nova. Amb `force_content` (marca
 * de la migració 0010) el substitueix sempre, amb el capo de la proposta, i desa l'anterior a
 * `replaced_content`.
 */
function refreshTranscriberContent(tx: Tx, songId: number, proposal: ProposalResult): void {
  const cur = tx
    .select({
      content: schema.songs.content,
      capo: schema.songs.capo,
      original: schema.songAnalyses.transcriberContent,
      force: schema.songAnalyses.forceContent,
    })
    .from(schema.songAnalyses)
    .innerJoin(schema.songs, eq(schema.songs.id, schema.songAnalyses.songId))
    .where(eq(schema.songAnalyses.songId, songId))
    .get()
  if (!cur) return
  const content = transcriberContentOf(proposal)
  if (cur.force) {
    tx.update(schema.songs)
      .set({ content, capo: proposal.capo ?? 0, updatedAt: NOW })
      .where(eq(schema.songs.id, songId))
      .run()
    tx.update(schema.songAnalyses)
      .set({ transcriberContent: content, forceContent: 0, replacedContent: cur.content })
      .where(eq(schema.songAnalyses.songId, songId))
      .run()
    return
  }
  if (!cur.original || cur.content !== cur.original || (cur.capo ?? 0) !== (proposal.capo ?? 0)) return
  if (content === cur.content) return
  tx.update(schema.songs).set({ content, updatedAt: NOW }).where(eq(schema.songs.id, songId)).run()
  tx.update(schema.songAnalyses)
    .set({ transcriberContent: content })
    .where(eq(schema.songAnalyses.songId, songId))
    .run()
}

/**
 * Desa el resultat d'una feina. Mode `new`: crea la cançó directament pública
 * (amb slugs, sense propietari ni proposta) + anàlisi. Mode `analyze`: només desa (o
 * sobreescriu) l'anàlisi i omple bpm/compàs si la cançó no en té. Mode
 * `update`: com `analyze`, però el bpm/compàs també s'actualitzen si encara
 * són els de l'anàlisi anterior (ningú no els ha editat), i el content també
 * si encara és el que va escriure el transcriptor. Les estadístiques
 * (si el worker les envia) es desen a la feina en tots els casos, i les dades
 * crues (`raw`) substitueixen les de la cançó: sense, s'esborren, perquè han
 * de ser les de l'anàlisi vigent. Les fonts d'acords de l'anàlisi (`chord_sources`)
 * es desen a song_chord_sources (saveChordSources).
 */
export function completeJob(
  worker: TranscriptionWorker,
  jobId: number,
  proposal: ProposalResult,
  analysis: AnalysisCompact,
  stats: JobStats | null = null,
  raw: Buffer | null = null,
  trace: Buffer | null = null,
): CompleteResult {
  const job = ownedRunningJob(worker.id, jobId)
  if (!job) return { status: "lost" }

  const metrics = songMetrics(analysis)
  const elapsedSeconds = sql`round((julianday('now') - julianday(${schema.transcriptionJobs.startedAt})) * 86400, 1)`
  const finish = {
    status: "done" as const,
    leaseUntil: null,
    error: null,
    finishedAt: NOW,
    elapsedSeconds,
    stats,
  }

  let songId: number

  if (job.mode === "analyze" || job.mode === "update") {
    if (!job.songId) throw new Error(`Feina ${job.id} en mode ${job.mode} sense cançó`)
    songId = job.songId
    db.transaction((tx) => {
      // bpm/compàs que va posar l'anàlisi anterior: si la cançó encara els té, no s'han editat a mà
      const previous = job.mode === "update"
        ? tx.select({ analysis: schema.songAnalyses.analysis }).from(schema.songAnalyses)
            .where(eq(schema.songAnalyses.songId, songId)).get()
        : undefined
      const prev = previous ? songMetrics(previous.analysis) : { bpm: null, timeSignature: null }
      const row = analysisRow(songId, job.id, analysis, worker)
      tx.insert(schema.songAnalyses)
        .values(row)
        .onConflictDoUpdate({ target: schema.songAnalyses.songId, set: row })
        .run()
      saveRaw(tx, songId, raw, worker)
      saveTrace(tx, songId, trace, worker)
      saveChordSources(tx, songId, analysis.chord_sources)
      if (job.mode === "update") refreshTranscriberContent(tx, songId, proposal)
      if (metrics.bpm !== null) {
        tx.update(schema.songs)
          .set({ bpm: metrics.bpm })
          .where(and(eq(schema.songs.id, songId),
                     prev.bpm !== null ? or(isNull(schema.songs.bpm), eq(schema.songs.bpm, prev.bpm)) : isNull(schema.songs.bpm)))
          .run()
        tx.update(schema.songs)
          .set({ timeSignature: metrics.timeSignature })
          .where(and(eq(schema.songs.id, songId),
                     prev.timeSignature !== null
                       ? or(isNull(schema.songs.timeSignature), eq(schema.songs.timeSignature, prev.timeSignature))
                       : isNull(schema.songs.timeSignature)))
          .run()
      }
      tx.update(schema.transcriptionJobs)
        .set({ ...finish, resultSongId: songId })
        .where(eq(schema.transcriptionJobs.id, job.id))
        .run()
    })
  } else {
    const title = job.title?.trim() || proposal.title.trim()
    const artist = job.artist?.trim() || proposal.artist.trim()
    const dup = findExistingSongByArtistTitle(artist, title)
    if (dup) {
      db.update(schema.transcriptionJobs)
        .set({
          status: "failed",
          leaseUntil: null,
          finishedAt: NOW,
          error: `Ja existeix (cançó ${dup.id})`,
          elapsedSeconds,
          stats,
        })
        .where(eq(schema.transcriptionJobs.id, job.id))
        .run()
      return { status: "duplicate", songId: dup.id }
    }

    // Les transcripcions es publiquen directament, sense passar per propostes
    const slugs = generateSlugsForNewSong(artist, title)
    const content = transcriberContentOf(proposal)

    let newSongId!: number
    db.transaction((tx) => {
      const songResult = tx
        .insert(schema.songs)
        .values({
          title,
          artist,
          key: proposal.key,
          capo: proposal.capo,
          content,
          language: job.language || proposal.language || "ca",
          tags: proposal.tags,
          youtubeUrl: job.sourceUrl,
          spotifyUrl: job.spotifyUrl,
          album: job.album,
          year: job.year,
          bpm: metrics.bpm,
          timeSignature: metrics.timeSignature,
          state: SONG_STATE.PUBLIC,
          ownerId: null,
          ...slugs,
        })
        .run()
      newSongId = Number(songResult.lastInsertRowid)

      tx.insert(schema.songAnalyses)
        .values({ ...analysisRow(newSongId, job.id, analysis, worker), transcriberContent: content })
        .run()
      saveRaw(tx, newSongId, raw, worker)
      saveTrace(tx, newSongId, trace, worker)
      saveChordSources(tx, newSongId, analysis.chord_sources)
      tx.update(schema.transcriptionJobs)
        .set({ ...finish, resultSongId: newSongId })
        .where(eq(schema.transcriptionJobs.id, job.id))
        .run()
    })
    songId = newSongId
  }

  // Estadístiques del worker (mitjana incremental del temps per cançó)
  const done = db
    .select({ elapsed: schema.transcriptionJobs.elapsedSeconds })
    .from(schema.transcriptionJobs)
    .where(eq(schema.transcriptionJobs.id, job.id))
    .get()
  const elapsed = done?.elapsed ?? null
  const n = worker.jobsDone + 1
  const avg =
    elapsed === null ? worker.avgSeconds : (worker.avgSeconds ?? elapsed) + (elapsed - (worker.avgSeconds ?? elapsed)) / n
  db.update(schema.transcriptionWorkers)
    .set({ jobsDone: n, avgSeconds: avg, lastSeenAt: NOW })
    .where(eq(schema.transcriptionWorkers.id, worker.id))
    .run()

  return { status: "ok", songId, proposalId: null }
}

/**
 * Fallada d'una feina. `released`: el worker s'ha aturat a mitja feina; torna
 * a la cua sense comptar com a intent. `permanent` (p. ex. vídeo no
 * disponible): no es reintenta. Altrament es reintenta més tard, fins a
 * MAX_ATTEMPTS intents.
 */
export function failJob(
  workerId: number,
  jobId: number,
  body: { error: string; released: boolean; kind: "permanent" | "temporary" },
): boolean {
  const job = ownedRunningJob(workerId, jobId)
  if (!job) return false

  if (body.released) {
    db.update(schema.transcriptionJobs).set(releasedToQueue).where(eq(schema.transcriptionJobs.id, jobId)).run()
    return true
  }

  // L'intent ja es va comptar en el claim
  const attempts = Math.max(job.attempts, 1)
  const final = body.kind === "permanent" || attempts >= MAX_ATTEMPTS
  const wait = RETRY_BASE_SECONDS * 2 ** (attempts - 1)
  db.update(schema.transcriptionJobs)
    .set({
      attempts,
      error: body.error,
      workerId: final ? job.workerId : null,
      leaseUntil: null,
      ...(final
        ? { status: "failed" as const, finishedAt: NOW }
        : { status: "queued" as const, startedAt: null, notBefore: sql`datetime('now', ${`+${wait} seconds`})` }),
    })
    .where(eq(schema.transcriptionJobs.id, jobId))
    .run()
  return true
}

// ─── Admin: encuar ──────────────────────────────────────────

export type EnqueueOutcome =
  | { index: number; status: "queued"; id: number }
  | { index: number; status: "duplicate" | "error"; error: string }

export function hasActiveJobForSong(songId: number): boolean {
  return !!db
    .select({ id: schema.transcriptionJobs.id })
    .from(schema.transcriptionJobs)
    .where(
      and(eq(schema.transcriptionJobs.songId, songId), inArray(schema.transcriptionJobs.status, ACTIVE_STATUSES)),
    )
    .get()
}

export function findJobForVideo(videoId: string): TranscriptionJob | null {
  // Poques feines actives: es filtren en memòria per id de vídeo (les URL poden variar)
  const rows = db
    .select()
    .from(schema.transcriptionJobs)
    .where(
      and(
        eq(schema.transcriptionJobs.mode, "new"),
        or(
          inArray(schema.transcriptionJobs.status, ACTIVE_STATUSES),
          and(eq(schema.transcriptionJobs.status, "done"), isNotNull(schema.transcriptionJobs.resultSongId)),
        ),
      ),
    )
    .all()
  return rows.find((r) => youtubeVideoId(r.sourceUrl) === videoId) ?? null
}

/** Feina activa (en cua o en curs) d'una cançó nova amb aquest artista i títol, si n'hi ha. */
export function findActiveJobByArtistTitle(artist: string, title: string): { id: number; status: string } | null {
  const row = db
    .select({ id: schema.transcriptionJobs.id, status: schema.transcriptionJobs.status })
    .from(schema.transcriptionJobs)
    .where(
      and(
        inArray(schema.transcriptionJobs.status, ACTIVE_STATUSES),
        sql`lower(trim(${schema.transcriptionJobs.artist})) = ${artist.trim().toLowerCase()}`,
        sql`lower(trim(${schema.transcriptionJobs.title})) = ${title.trim().toLowerCase()}`,
      ),
    )
    .get()
  return row ?? null
}

export function enqueueJobs(jobs: EnqueueJob[], priority: number, userId: number): EnqueueOutcome[] {
  return jobs.map((j, index): EnqueueOutcome => {
    if (j.mode === "analyze") {
      if (!j.song_id) return { index, status: "error", error: "Falta la cançó" }
      const song = db
        .select({ id: schema.songs.id, title: schema.songs.title, artist: schema.songs.artist,
                  language: schema.songs.language, youtubeUrl: schema.songs.youtubeUrl })
        .from(schema.songs)
        .where(eq(schema.songs.id, j.song_id))
        .get()
      if (!song) return { index, status: "error", error: "Cançó no trobada" }
      const sourceUrl = j.source_url ?? song.youtubeUrl
      if (!sourceUrl || !youtubeVideoId(sourceUrl)) {
        return { index, status: "error", error: "La cançó no té cap vídeo de YouTube" }
      }
      if (hasActiveJobForSong(song.id)) {
        return { index, status: "duplicate", error: "Ja és a la cua" }
      }
      const r = db
        .insert(schema.transcriptionJobs)
        .values({
          mode: "analyze",
          sourceUrl,
          title: song.title,
          artist: song.artist,
          language: j.language ?? song.language,
          lyricsText: j.lyrics_text ?? null,
          songId: song.id,
          priority,
          createdBy: userId,
        })
        .run()
      return { index, status: "queued", id: Number(r.lastInsertRowid) }
    }

    if (!j.source_url) return { index, status: "error", error: "Falta l'enllaç de YouTube" }
    const videoId = youtubeVideoId(j.source_url)
    if (!videoId) return { index, status: "error", error: "URL de YouTube no vàlida" }
    if (j.title && j.artist) {
      const dup = findExistingSongByArtistTitle(j.artist, j.title)
      if (dup) return { index, status: "duplicate", error: `Ja existeix (cançó ${dup.id})` }
    }
    const previous = findJobForVideo(videoId)
    if (previous) return { index, status: "duplicate", error: `Aquest vídeo ja té una feina (${previous.id})` }

    const r = db
      .insert(schema.transcriptionJobs)
      .values({
        mode: "new",
        sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
        title: j.title || null,
        artist: j.artist || null,
        language: j.language || null,
        lyricsText: j.lyrics_text || null,
        spotifyUrl: j.spotify_url || null,
        album: j.album || null,
        year: j.year ?? null,
        durationS: j.duration_s ?? null,
        priority,
        createdBy: userId,
      })
      .run()
    return { index, status: "queued", id: Number(r.lastInsertRowid) }
  })
}

/** Encua `analyze` per a les cançons públiques amb YouTube que no tenen anàlisi ni feina activa. */
/**
 * Encua `analyze` per a les cançons públiques amb YouTube que no en tenen (`missing: "analysis"`)
 * o que en tenen una d'abans que el transcriptor detectés l'estil rítmic (`missing: "rhythm"`).
 */
export function enqueueAnalyzeMissing(priority: number, userId: number, missing: "analysis" | "rhythm" = "analysis"): number {
  const analysed =
    missing === "analysis"
      ? db.select({ id: schema.songAnalyses.songId }).from(schema.songAnalyses)
      : db
          .select({ id: schema.songAnalyses.songId })
          .from(schema.songAnalyses)
          .where(sql`json_extract(${schema.songAnalyses.analysis}, '$.rhythm') IS NOT NULL`)
  const withAnalysis = db.select({ id: schema.songAnalyses.songId }).from(schema.songAnalyses)
  const active = db
    .select({ id: schema.transcriptionJobs.songId })
    .from(schema.transcriptionJobs)
    .where(
      and(isNotNull(schema.transcriptionJobs.songId), inArray(schema.transcriptionJobs.status, ACTIVE_STATUSES)),
    )
  const songs = db
    .select({ id: schema.songs.id })
    .from(schema.songs)
    .where(
      and(
        eq(schema.songs.state, SONG_STATE.PUBLIC),
        isNotNull(schema.songs.youtubeUrl),
        ne(schema.songs.youtubeUrl, ""),
        notInArray(schema.songs.id, analysed),
        notInArray(schema.songs.id, active),
        missing === "rhythm" ? inArray(schema.songs.id, withAnalysis) : undefined,
      ),
    )
    .orderBy(asc(schema.songs.id))
    .all()
  const outcomes = enqueueJobs(
    songs.map((s) => ({ mode: "analyze", song_id: s.id })),
    priority,
    userId,
  )
  return outcomes.filter((o) => o.status === "queued").length
}

// ─── Admin: consulta i accions ───────────────────────────────

const FINISHED_MAX_LIMIT = 500

type JobStatusValue = TranscriptionJob["status"]

const listCols = {
  id: schema.transcriptionJobs.id,
  mode: schema.transcriptionJobs.mode,
  sourceUrl: schema.transcriptionJobs.sourceUrl,
  title: schema.transcriptionJobs.title,
  artist: schema.transcriptionJobs.artist,
  songId: schema.transcriptionJobs.songId,
  spotifyUrl: schema.transcriptionJobs.spotifyUrl,
  durationS: schema.transcriptionJobs.durationS,
  status: schema.transcriptionJobs.status,
  priority: schema.transcriptionJobs.priority,
  workerId: schema.transcriptionJobs.workerId,
  workerName: schema.transcriptionWorkers.name,
  attempts: schema.transcriptionJobs.attempts,
  notBefore: schema.transcriptionJobs.notBefore,
  error: schema.transcriptionJobs.error,
  resultSongId: schema.transcriptionJobs.resultSongId,
  resultProposalId: sql<number | null>`(SELECT id FROM song_proposals WHERE song_id = ${schema.transcriptionJobs.resultSongId} ORDER BY id DESC LIMIT 1)`,
  elapsedSeconds: schema.transcriptionJobs.elapsedSeconds,
  stats: schema.transcriptionJobs.stats,
  createdAt: schema.transcriptionJobs.createdAt,
  startedAt: schema.transcriptionJobs.startedAt,
  finishedAt: schema.transcriptionJobs.finishedAt,
}

function listBase() {
  return db
    .select(listCols)
    .from(schema.transcriptionJobs)
    .leftJoin(schema.transcriptionWorkers, eq(schema.transcriptionJobs.workerId, schema.transcriptionWorkers.id))
}

type ListRow = Awaited<ReturnType<ReturnType<typeof listBase>["all"]>>[number]

function mapListRow(j: ListRow) {
  return {
    id: j.id,
    mode: j.mode,
    source_url: j.sourceUrl,
    title: j.title,
    artist: j.artist,
    song_id: j.songId,
    spotify_url: j.spotifyUrl,
    duration_s: j.durationS,
    status: j.status,
    priority: j.priority,
    worker_id: j.workerId,
    worker_name: j.workerName,
    attempts: j.attempts,
    not_before: j.notBefore,
    error: j.error,
    result_song_id: j.resultSongId,
    result_proposal_id: j.mode === "new" ? j.resultProposalId : null,
    elapsed_seconds: j.elapsedSeconds,
    stats: j.stats ?? null,
    created_at: j.createdAt,
    started_at: j.startedAt,
    finished_at: j.finishedAt,
  }
}

/**
 * La cua en l'ordre en què es processarà: primer les en curs, després les en cua
 * que ja es poden agafar (en l'ordre del claim) i al final les ajornades, per data.
 * `position` és l'ordre de sortida de les que encara no ha agafat cap worker.
 */
export function listQueue() {
  expireLeases()
  const running = listBase()
    .where(eq(schema.transcriptionJobs.status, "running"))
    .orderBy(asc(schema.transcriptionJobs.startedAt), asc(schema.transcriptionJobs.id))
    .all()
  const ready = listBase()
    .where(and(eq(schema.transcriptionJobs.status, "queued"), availableNow))
    .orderBy(...queueOrderBy(getQueueOrder()))
    .all()
  const deferred = listBase()
    .where(and(eq(schema.transcriptionJobs.status, "queued"), sql`${schema.transcriptionJobs.notBefore} > datetime('now')`))
    .orderBy(asc(schema.transcriptionJobs.notBefore), asc(schema.transcriptionJobs.id))
    .all()
  return [
    ...running.map((j) => ({ ...mapListRow(j), position: null, deferred: false })),
    ...ready.map((j, i) => ({ ...mapListRow(j), position: i + 1, deferred: false })),
    ...deferred.map((j, i) => ({ ...mapListRow(j), position: ready.length + i + 1, deferred: true })),
  ]
}

/** Feines acabades (fetes, fallades o cancel·lades), de la més recent a la més antiga. */
export function listFinished(filter: { status?: JobStatusValue; workerId?: number; limit: number }) {
  const statuses = filter.status ? [filter.status] : (["done", "failed", "cancelled"] as JobStatusValue[])
  return listBase()
    .where(
      and(
        inArray(schema.transcriptionJobs.status, statuses),
        filter.workerId ? eq(schema.transcriptionJobs.workerId, filter.workerId) : undefined,
      ),
    )
    .orderBy(desc(schema.transcriptionJobs.finishedAt), desc(schema.transcriptionJobs.id))
    .limit(Math.min(Math.max(filter.limit, 1), FINISHED_MAX_LIMIT))
    .all()
    .map(mapListRow)
}

export function countJobsByStatus(): Record<string, number> {
  const rows = db
    .select({ status: schema.transcriptionJobs.status, n: sql<number>`count(*)` })
    .from(schema.transcriptionJobs)
    .groupBy(schema.transcriptionJobs.status)
    .all()
  return Object.fromEntries(rows.map((r) => [r.status, r.n]))
}

/**
 * `cancel`: una feina en cua o en curs (el worker ho veurà al següent heartbeat).
 * `retry`: torna a la cua. `top`: «Processa-la ara», la passa davant de totes les en cua.
 */
export function jobAction(id: number, action: "cancel" | "retry" | "top"): boolean {
  if (action === "cancel") {
    const r = db
      .update(schema.transcriptionJobs)
      .set({ status: "cancelled", leaseUntil: null, finishedAt: NOW })
      .where(and(eq(schema.transcriptionJobs.id, id), inArray(schema.transcriptionJobs.status, ACTIVE_STATUSES)))
      .run()
    return r.changes > 0
  }
  if (action === "top") {
    const max = db
      .select({ p: sql<number | null>`max(${schema.transcriptionJobs.priority})` })
      .from(schema.transcriptionJobs)
      .where(and(eq(schema.transcriptionJobs.status, "queued"), ne(schema.transcriptionJobs.id, id)))
      .get()
    const r = db
      .update(schema.transcriptionJobs)
      .set({ priority: (max?.p ?? 0) + 1, notBefore: null })
      .where(and(eq(schema.transcriptionJobs.id, id), eq(schema.transcriptionJobs.status, "queued")))
      .run()
    return r.changes > 0
  }
  const r = db
    .update(schema.transcriptionJobs)
    .set({
      status: "queued",
      attempts: 0,
      notBefore: null,
      error: null,
      workerId: null,
      startedAt: null,
      finishedAt: null,
      elapsedSeconds: null,
    })
    .where(
      and(eq(schema.transcriptionJobs.id, id), inArray(schema.transcriptionJobs.status, ["failed", "cancelled"])),
    )
    .run()
  return r.changes > 0
}

/** Cancel·la totes les feines en cua (les que són en curs continuen). Retorna quantes. */
export function cancelQueued(): number {
  return db
    .update(schema.transcriptionJobs)
    .set({ status: "cancelled", finishedAt: NOW })
    .where(eq(schema.transcriptionJobs.status, "queued"))
    .run().changes
}

// ─── Admin: workers ─────────────────────────────────────────

export function listWorkers() {
  return db
    .select()
    .from(schema.transcriptionWorkers)
    .orderBy(asc(schema.transcriptionWorkers.id))
    .all()
    .map((w) => ({
      id: w.id,
      name: w.name,
      active: !!w.active,
      device_info: w.deviceInfo,
      app_version: w.appVersion,
      last_seen_at: w.lastSeenAt,
      jobs_done: w.jobsDone,
      avg_seconds: w.avgSeconds,
      created_at: w.createdAt,
    }))
}

/** Crea un worker i en retorna el token. És l'únic moment en què es pot veure. */
export function createWorker(name: string, userId: number): { id: number; token: string } {
  const token = generateWorkerToken()
  const r = db
    .insert(schema.transcriptionWorkers)
    .values({ name, tokenHash: hashWorkerToken(token), createdBy: userId })
    .run()
  return { id: Number(r.lastInsertRowid), token }
}

export function setWorkerActive(id: number, active: boolean): boolean {
  const r = db
    .update(schema.transcriptionWorkers)
    .set({ active: active ? 1 : 0 })
    .where(eq(schema.transcriptionWorkers.id, id))
    .run()
  return r.changes > 0
}

export function deleteWorker(id: number): boolean {
  // Les feines en curs d'aquest worker tornen a la cua, com si les hagués alliberat
  db.update(schema.transcriptionJobs)
    .set(releasedToQueue)
    .where(and(eq(schema.transcriptionJobs.workerId, id), eq(schema.transcriptionJobs.status, "running")))
    .run()
  const r = db.delete(schema.transcriptionWorkers).where(eq(schema.transcriptionWorkers.id, id)).run()
  return r.changes > 0
}

// ─── Classificacions dels workers ───────────────────────────

/** Mínim de cançons (sense cache i amb durada) per entrar a la classificació de rapidesa. */
export const LEADERBOARD_MIN_SONGS_SPEED = 5
const LEADERBOARD_TOP = 3

export type LeaderboardKey = "songs" | "total_time" | "speed"
export interface LeaderboardEntry {
  rank: number
  worker_id: number
  name: string
  value: number
  me: boolean
}
export interface LeaderboardBoard {
  top: LeaderboardEntry[]
  /** Posició del worker que consulta; `rank` null si no hi arriba (rapidesa: menys cançons del mínim). */
  me: { rank: number | null; value: number | null; songs: number } | null
}
export type LeaderboardPeriod = Record<LeaderboardKey, LeaderboardBoard>

interface WorkerTotals {
  id: number
  name: string
  songs: number
  total_time: number | null
  speed_e: number | null
  speed_dur: number | null
  speed_n: number
  first_at: string
}

/**
 * Totals per worker de les feines acabades. Hi surten tots els workers, també els
 * desactivats; els eliminats perden les feines (FK `SET NULL`). Les feines amb
 * alguna etapa servida de la cache local del worker compten com a cançó però no
 * per als temps. El temps és `elapsed_seconds`, mesurat pel servidor.
 */
function workerTotals(since: string | null): WorkerTotals[] {
  return db.all<WorkerTotals>(sql`
    WITH j AS (
      SELECT worker_id, elapsed_seconds AS e, finished_at,
             CASE WHEN stats IS NULL THEN NULL
                  ELSE coalesce(json_array_length(stats, '$.timing.cached'), 0) END AS n_cached,
             json_extract(stats, '$.audio.duration_s') AS dur
      FROM transcription_jobs
      WHERE status = 'done' AND worker_id IS NOT NULL
        ${since ? sql`AND finished_at >= ${since}` : sql``}
    ), v AS (
      SELECT *, (n_cached = 0 AND dur > 0 AND e IS NOT NULL) AS speed_ok FROM j
    )
    SELECT w.id AS id, w.name AS name,
           count(*) AS songs,
           sum(CASE WHEN coalesce(n_cached, 0) = 0 THEN e END) AS total_time,
           sum(CASE WHEN speed_ok THEN e END) AS speed_e,
           sum(CASE WHEN speed_ok THEN dur END) AS speed_dur,
           coalesce(sum(speed_ok), 0) AS speed_n,
           min(finished_at) AS first_at
    FROM v JOIN transcription_workers w ON w.id = v.worker_id
    GROUP BY w.id
  `)
}

interface BoardSpec {
  value: (t: WorkerTotals) => number | null
  /** Cançons que compten per a aquesta classificació. */
  count: (t: WorkerTotals) => number
  ascending: boolean
  minSongs: number
}

const round1 = (x: number) => Math.round(x * 10) / 10

const BOARDS: Record<LeaderboardKey, BoardSpec> = {
  songs: { value: (t) => t.songs, count: (t) => t.songs, ascending: false, minSongs: 1 },
  total_time: {
    value: (t) => (t.total_time === null ? null : Math.round(t.total_time)),
    count: (t) => t.songs,
    ascending: false,
    minSongs: 1,
  },
  // Segons de càlcul per minut d'àudio: com més baix, millor
  speed: {
    value: (t) => (t.speed_e !== null && t.speed_dur ? round1(t.speed_e / (t.speed_dur / 60)) : null),
    count: (t) => t.speed_n,
    ascending: true,
    minSongs: LEADERBOARD_MIN_SONGS_SPEED,
  },
}

function board(totals: WorkerTotals[], meId: number | null, top: number, spec: BoardSpec): LeaderboardBoard {
  // En cas d'empat, guanya qui hi va arribar primer
  const ranked = totals
    .map((t) => ({ t, v: spec.value(t) }))
    .filter((x): x is { t: WorkerTotals; v: number } => x.v !== null && spec.count(x.t) >= spec.minSongs)
    .sort((a, b) => (spec.ascending ? a.v - b.v : b.v - a.v) || a.t.first_at.localeCompare(b.t.first_at))
  const entries = ranked.map(({ t, v }, i) => ({
    rank: i + 1,
    worker_id: t.id,
    name: t.name,
    value: v,
    me: t.id === meId,
  }))
  const mine = meId === null ? undefined : totals.find((t) => t.id === meId)
  const myEntry = entries.find((e) => e.me)
  return {
    top: entries.slice(0, top),
    me: mine ? { rank: myEntry?.rank ?? null, value: spec.value(mine), songs: spec.count(mine) } : null,
  }
}

function leaderboardPeriod(since: string | null, meId: number | null, top: number): LeaderboardPeriod {
  const totals = workerTotals(since)
  return {
    songs: board(totals, meId, top, BOARDS.songs),
    total_time: board(totals, meId, top, BOARDS.total_time),
    speed: board(totals, meId, top, BOARDS.speed),
  }
}

/**
 * Classificacions de sempre i del mes en curs (UTC). `meId`: worker que consulta
 * (null a l'admin). `top`: quantes posicions es retornen (l'admin les vol totes).
 */
export function getLeaderboards(meId: number | null, top = LEADERBOARD_TOP) {
  const monthStart = db.get<{ d: string }>(sql`SELECT datetime('now', 'start of month') AS d`)!.d
  return {
    min_songs_speed: LEADERBOARD_MIN_SONGS_SPEED,
    periods: {
      all: leaderboardPeriod(null, meId, top),
      month: leaderboardPeriod(monthStart, meId, top),
    },
  }
}

// ─── Anàlisi d'una cançó ────────────────────────────────────

/**
 * Anàlisi vigent d'una cançó, o null. Si el youtubeUrl de la cançó ha canviat
 * des que es va fer, l'anàlisi és d'un altre àudio i no es retorna.
 */
export function getCurrentSongAnalysis(songId: number) {
  const row = db
    .select({
      analysis: schema.songAnalyses,
      youtubeUrl: schema.songs.youtubeUrl,
    })
    .from(schema.songAnalyses)
    .innerJoin(schema.songs, eq(schema.songs.id, schema.songAnalyses.songId))
    .where(eq(schema.songAnalyses.songId, songId))
    .get()
  if (!row) return null
  const current = row.youtubeUrl ? youtubeVideoId(row.youtubeUrl) : null
  if (row.analysis.youtubeId && current !== row.analysis.youtubeId) return null
  return row.analysis
}

// ─── Qualitat de la sincronització (llistes) ────────────────

export interface SongAnalysisSummary {
  /** L'anàlisi és del vídeo actual de la cançó. */
  current: boolean
  quality: SyncQuality | null
  /** Versió del transcriptor amb què es va fer (o actualitzar per últim cop). */
  appVersion: string | null
}

function syncHashOf(content: string, capo: number | null): string {
  return createHash("sha1").update(`${capo ?? 0}\n${content}`).digest("hex")
}

/**
 * Resum de l'anàlisi de cada cançó (les que no en tenen no hi surten). La
 * qualitat es desa a song_analyses i només es recalcula (amb syncAnalysis)
 * quan el content o el capo han canviat des de l'últim càlcul, o quan
 * l'anàlisi és nova.
 */
export function getAnalysisSummaries(songIds: number[]): Map<number, SongAnalysisSummary> {
  const out = new Map<number, SongAnalysisSummary>()
  if (songIds.length === 0) return out
  const rows = db
    .select({
      songId: schema.songAnalyses.songId,
      youtubeId: schema.songAnalyses.youtubeId,
      appVersion: schema.songAnalyses.appVersion,
      syncQuality: schema.songAnalyses.syncQuality,
      syncHash: schema.songAnalyses.syncHash,
      youtubeUrl: schema.songs.youtubeUrl,
      content: schema.songs.content,
      capo: schema.songs.capo,
    })
    .from(schema.songAnalyses)
    .innerJoin(schema.songs, eq(schema.songs.id, schema.songAnalyses.songId))
    .where(inArray(schema.songAnalyses.songId, songIds))
    .all()

  for (const r of rows) {
    const videoId = r.youtubeUrl ? youtubeVideoId(r.youtubeUrl) : null
    const current = !r.youtubeId || videoId === r.youtubeId
    if (!current) {
      out.set(r.songId, { current: false, quality: null, appVersion: r.appVersion })
      continue
    }
    const hash = syncHashOf(r.content, r.capo)
    let quality = r.syncQuality ?? null
    if (r.syncHash !== hash || !quality) {
      const full = db
        .select({ analysis: schema.songAnalyses.analysis })
        .from(schema.songAnalyses)
        .where(eq(schema.songAnalyses.songId, r.songId))
        .get()
      if (!full) continue
      try {
        quality = syncAnalysis(full.analysis, r.content, r.capo ?? 0).quality
      } catch (err) {
        console.error(`[getAnalysisSummaries] cançó ${r.songId}`, err)
        quality = null
      }
      db.update(schema.songAnalyses)
        .set({ syncQuality: quality, syncHash: hash })
        .where(eq(schema.songAnalyses.songId, r.songId))
        .run()
    }
    out.set(r.songId, { current: true, quality, appVersion: r.appVersion })
  }
  return out
}

/**
 * Reproductor de la pàgina de la cançó: null si no té cap anàlisi vigent; si en té, si la
 * sincronització amb el content actual és prou bona (amb la cache de getAnalysisSummaries).
 */
export function playerAvailability(songId: number): { ok: boolean } | null {
  const summary = getAnalysisSummaries([songId]).get(songId)
  if (!summary?.current) return null
  return { ok: summary.quality?.ok ?? false }
}

/** `playerAvailability` de diverses cançons d'un cop (visor de cançoners). */
export function playerAvailabilities(songIds: number[]): Record<number, { ok: boolean } | null> {
  const summaries = getAnalysisSummaries([...new Set(songIds)])
  const out: Record<number, { ok: boolean } | null> = {}
  for (const id of songIds) {
    const s = summaries.get(id)
    out[id] = s?.current ? { ok: s.quality?.ok ?? false } : null
  }
  return out
}
