import "server-only"
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { db, schema } from "@/db/client"
import type { SongProposal } from "@/db/schema"
import type { NewProposal, ProposalMatch } from "@/lib/schemas/proposal"
import { songHref } from "@/lib/songKind"
import { youtubeVideoId } from "@/lib/youtube"
import { publishedSongIndex } from "./songs"
import { enqueueJobs, findActiveJobByArtistTitle, findJobForVideo } from "./transcriptions"

/**
 * Propostes de cançons (taula `song_proposals`): la petició d'una cançó, només
 * amb metadades i enllaços. Les fan els usuaris des de l'app (triant-la de
 * Spotify) o l'admin des de la pestanya Propostes. L'admin en revisa el vídeo i
 * les aprova: aprovar-ne una encua una feina `new` del transcriptor, que publica
 * la cançó quan acaba (`completeJob`).
 */

/** Màxim de propostes pendents per usuari (les dels admins no tenen límit). */
export const MAX_PENDING_PER_USER = 20

const norm = (s: string) => s.trim().toLowerCase()

// ─── Crear ──────────────────────────────────────────────────

export type CreateOutcome =
  | { status: "created"; id: number }
  | { status: "exists"; song_id: number }
  | { status: "pending"; id: number }
  | { status: "queued"; job_id: number }

/**
 * Crea propostes noves. Cap es duplica: si la cançó ja és publicada, ja hi ha
 * una proposta pendent igual (mateix Spotify, o mateix artista i títol) o ja és
 * a la cua del transcriptor, es retorna el motiu en comptes de crear-la.
 */
export function createProposals(rows: NewProposal[], userId: number, source: "user" | "admin"): CreateOutcome[] {
  const published = publishedSongIndex()
  const pending = db
    .select({
      id: schema.songProposals.id,
      title: schema.songProposals.title,
      artist: schema.songProposals.artist,
      spotifyId: schema.songProposals.spotifyId,
      youtubeUrl: schema.songProposals.youtubeUrl,
    })
    .from(schema.songProposals)
    .where(eq(schema.songProposals.status, "pending"))
    .all()

  return rows.map((p): CreateOutcome => {
    const songId = published(p.artist, p.title)
    if (songId !== null) return { status: "exists", song_id: songId }

    const videoId = p.youtube_url ? youtubeVideoId(p.youtube_url) : null
    const same = pending.find(
      (q) =>
        (p.spotify_id && q.spotifyId === p.spotify_id) ||
        (videoId && q.youtubeUrl && youtubeVideoId(q.youtubeUrl) === videoId) ||
        (norm(q.artist) === norm(p.artist) && norm(q.title) === norm(p.title)),
    )
    if (same) return { status: "pending", id: same.id }

    const job = findActiveJobByArtistTitle(p.artist, p.title) ?? (videoId ? findJobForVideo(videoId) : null)
    if (job) return { status: "queued", job_id: job.id }

    const r = db
      .insert(schema.songProposals)
      .values({
        userId,
        source,
        title: p.title,
        artist: p.artist,
        album: p.album ?? null,
        year: p.year ?? null,
        language: p.language ?? null,
        durationS: p.duration_s ?? null,
        spotifyId: p.spotify_id ?? null,
        spotifyUrl: p.spotify_url ?? null,
        imageUrl: p.image_url ?? null,
        youtubeUrl: videoId ? `https://www.youtube.com/watch?v=${videoId}` : null,
      })
      .run()
    const id = Number(r.lastInsertRowid)
    // Perquè les comprovacions de les files següents la tinguin en compte
    pending.push({ id, title: p.title, artist: p.artist, spotifyId: p.spotify_id ?? null, youtubeUrl: p.youtube_url ?? null })
    return { status: "created", id }
  })
}

export function countPendingByUser(userId: number): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.songProposals)
    .where(and(eq(schema.songProposals.userId, userId), eq(schema.songProposals.status, "pending")))
    .get()
  return row?.n ?? 0
}

export function getPendingCount(): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.songProposals)
    .where(eq(schema.songProposals.status, "pending"))
    .get()
  return row?.n ?? 0
}

export function getProposal(id: number): SongProposal | null {
  return db.select().from(schema.songProposals).where(eq(schema.songProposals.id, id)).get() ?? null
}

// ─── Llistes ────────────────────────────────────────────────

type ProposalStatus = SongProposal["status"]

const listCols = {
  p: schema.songProposals,
  proposerName: schema.users.name,
  proposerAvatar: schema.users.avatarUrl,
  jobStatus: schema.transcriptionJobs.status,
  jobError: schema.transcriptionJobs.error,
  resultSongId: schema.transcriptionJobs.resultSongId,
  songState: schema.songs.state,
  artistSlug: schema.songs.artistSlug,
  songSlug: schema.songs.songSlug,
}

function baseQuery() {
  return db
    .select(listCols)
    .from(schema.songProposals)
    .leftJoin(schema.users, eq(schema.users.id, schema.songProposals.userId))
    .leftJoin(schema.transcriptionJobs, eq(schema.transcriptionJobs.id, schema.songProposals.jobId))
    .leftJoin(schema.songs, eq(schema.songs.id, schema.transcriptionJobs.resultSongId))
}

type ListRow = Awaited<ReturnType<ReturnType<typeof baseQuery>["all"]>>[number]

function mapRow(r: ListRow) {
  const p = r.p
  return {
    id: p.id,
    status: p.status,
    source: p.source,
    title: p.title,
    artist: p.artist,
    album: p.album,
    year: p.year,
    language: p.language,
    duration_s: p.durationS,
    spotify_id: p.spotifyId,
    spotify_url: p.spotifyUrl,
    image_url: p.imageUrl,
    youtube_url: p.youtubeUrl,
    notes: p.notes,
    error: p.error,
    created_at: p.createdAt,
    reviewed_at: p.reviewedAt,
    proposer_name: r.proposerName,
    proposer_avatar: r.proposerAvatar,
    job:
      p.jobId !== null && r.jobStatus !== null
        ? {
            id: p.jobId,
            status: r.jobStatus,
            error: r.jobError,
            song_href:
              r.resultSongId !== null && r.songState !== null
                ? songHref({ id: r.resultSongId, state: r.songState, artist_slug: r.artistSlug, song_slug: r.songSlug })
                : null,
          }
        : null,
  }
}

/** Propostes d'un usuari (les retirades no hi surten). */
export function listOwnProposals(userId: number) {
  return baseQuery()
    .where(and(eq(schema.songProposals.userId, userId), sql`${schema.songProposals.status} != 'cancelled'`))
    .orderBy(desc(schema.songProposals.id))
    .all()
    .map(mapRow)
}

/**
 * Propostes per a l'admin. Les pendents porten també els candidats de YouTube i
 * si la cançó ja existeix o ja és a la cua (es calcula ara: pot haver canviat
 * des que es va proposar).
 */
export function listProposalsForAdmin(status: ProposalStatus | "all", limit = 500) {
  const rows = baseQuery()
    .where(status === "all" ? undefined : eq(schema.songProposals.status, status))
    .orderBy(status === "pending" ? schema.songProposals.id : desc(schema.songProposals.id))
    .limit(limit)
    .all()

  const pendingRows = rows.filter((r) => r.p.status === "pending")
  const published = pendingRows.length > 0 ? publishedSongIndex() : null
  return rows.map((r) => {
    const base = mapRow(r)
    if (r.p.status !== "pending" || !published) return { ...base, match: null, checks: null }
    const match = r.p.match
    // Feines que ja hi ha per a cada vídeo (el triat i els candidats)
    const videoIds = new Set<string>()
    const chosen = r.p.youtubeUrl ? youtubeVideoId(r.p.youtubeUrl) : null
    if (chosen) videoIds.add(chosen)
    for (const c of match?.candidates ?? []) videoIds.add(c.video_id)
    const existingJobs: Record<string, { id: number; status: string }> = {}
    for (const v of videoIds) {
      const job = findJobForVideo(v)
      if (job) existingJobs[v] = { id: job.id, status: job.status }
    }
    return {
      ...base,
      match,
      checks: {
        duplicate_song_id: published(r.p.artist, r.p.title),
        queued_job: findActiveJobByArtistTitle(r.p.artist, r.p.title),
        existing_jobs: existingJobs,
      },
    }
  })
}

// ─── Canvis ─────────────────────────────────────────────────

/** Desa els candidats de YouTube; si encara no n'hi ha cap de triat, tria el millor. */
export function setProposalMatch(id: number, match: ProposalMatch, meta: { album?: string | null; year?: number | null; image_url?: string | null } = {}) {
  const current = getProposal(id)
  if (!current) return
  const best = match.candidates[0]?.video_id
  db.update(schema.songProposals)
    .set({
      match,
      youtubeUrl: current.youtubeUrl ?? (best ? `https://www.youtube.com/watch?v=${best}` : null),
      album: current.album ?? meta.album ?? null,
      year: current.year ?? meta.year ?? null,
      imageUrl: current.imageUrl ?? meta.image_url ?? null,
    })
    .where(eq(schema.songProposals.id, id))
    .run()
}

export function setProposalVideo(id: number, youtubeUrl: string): boolean {
  const videoId = youtubeVideoId(youtubeUrl)
  if (!videoId) return false
  const r = db
    .update(schema.songProposals)
    .set({ youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`, error: null })
    .where(and(eq(schema.songProposals.id, id), eq(schema.songProposals.status, "pending")))
    .run()
  return r.changes > 0
}

export function rejectProposals(ids: number[], reviewerId: number, notes: string | null): number {
  if (ids.length === 0) return 0
  const r = db
    .update(schema.songProposals)
    .set({ status: "rejected", notes: notes || null, reviewerId, reviewedAt: sql`(datetime('now'))` })
    .where(and(inArray(schema.songProposals.id, ids), eq(schema.songProposals.status, "pending")))
    .run()
  return r.changes
}

/**
 * Admin: treu propostes pendents de la llista. Les que ha afegit un admin
 * s'esborren; les dels usuaris es rebutgen (sense motiu), perquè ho vegin.
 */
export function discardProposals(ids: number[], reviewerId: number): number {
  if (ids.length === 0) return 0
  return db.transaction((tx) => {
    const deleted = tx
      .delete(schema.songProposals)
      .where(
        and(
          inArray(schema.songProposals.id, ids),
          eq(schema.songProposals.status, "pending"),
          eq(schema.songProposals.source, "admin"),
        ),
      )
      .run().changes
    const rejected = tx
      .update(schema.songProposals)
      .set({ status: "rejected", reviewerId, reviewedAt: sql`(datetime('now'))` })
      .where(and(inArray(schema.songProposals.id, ids), eq(schema.songProposals.status, "pending")))
      .run().changes
    return deleted + rejected
  })
}

/** L'usuari retira una proposta seva encara pendent. */
export function cancelProposal(id: number, userId: number): boolean {
  const r = db
    .update(schema.songProposals)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(schema.songProposals.id, id),
        eq(schema.songProposals.userId, userId),
        eq(schema.songProposals.status, "pending"),
      ),
    )
    .run()
  return r.changes > 0
}

export type ApproveOutcome = { id: number; status: "queued"; job_id: number } | { id: number; status: "error"; error: string }

/**
 * Aprova propostes: encua una feina `new` del transcriptor per a cadascuna (amb
 * el vídeo triat i les metadades). Les que no es poden encuar (ja existeix, el
 * vídeo ja té feina…) continuen pendents i en guarden l'error.
 */
export function approveProposals(
  ids: number[],
  opts: { language: string | null; priority: boolean },
  reviewerId: number,
): ApproveOutcome[] {
  const rows = db
    .select()
    .from(schema.songProposals)
    .where(and(inArray(schema.songProposals.id, ids), eq(schema.songProposals.status, "pending")))
    .all()
  const byId = new Map(rows.map((r) => [r.id, r]))

  return ids.map((id): ApproveOutcome => {
    const p = byId.get(id)
    if (!p) return { id, status: "error", error: "La proposta ja no és pendent" }
    if (!p.youtubeUrl) {
      db.update(schema.songProposals).set({ error: "Falta el vídeo" }).where(eq(schema.songProposals.id, id)).run()
      return { id, status: "error", error: "Falta el vídeo" }
    }
    const [outcome] = enqueueJobs(
      [
        {
          mode: "new",
          source_url: p.youtubeUrl,
          title: p.title,
          artist: p.artist,
          ...(p.spotifyUrl ? { spotify_url: p.spotifyUrl } : {}),
          ...(p.album ? { album: p.album } : {}),
          ...(p.year ? { year: p.year } : {}),
          ...(p.durationS ? { duration_s: p.durationS } : {}),
          ...((opts.language ?? p.language) ? { language: (opts.language ?? p.language)! } : {}),
        },
      ],
      opts.priority ? 1 : 0,
      reviewerId,
    )
    if (outcome.status === "queued") {
      db.update(schema.songProposals)
        .set({
          status: "approved",
          jobId: outcome.id,
          error: null,
          reviewerId,
          reviewedAt: sql`(datetime('now'))`,
        })
        .where(eq(schema.songProposals.id, id))
        .run()
      return { id, status: "queued", job_id: outcome.id }
    }
    const error = outcome.error
    db.update(schema.songProposals).set({ error }).where(eq(schema.songProposals.id, id)).run()
    return { id, status: "error", error }
  })
}

/** Comptadors per a la pàgina del compte. */
export function proposalCountsForUser(userId: number): { total: number; pending: number } {
  const row = db
    .select({
      total: sql<number>`count(*)`,
      pending: sql<number>`sum(case when ${schema.songProposals.status} = 'pending' then 1 else 0 end)`,
    })
    .from(schema.songProposals)
    .where(and(eq(schema.songProposals.userId, userId), sql`${schema.songProposals.status} != 'cancelled'`))
    .get()
  return { total: row?.total ?? 0, pending: row?.pending ?? 0 }
}
