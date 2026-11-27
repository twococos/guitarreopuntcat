import type { SpotifyKind } from "@/lib/spotify/url"
import type { ProposalMatch } from "@/lib/schemas/proposal"

/** D'on ve una tanda de cançons de Spotify (per a l'avís en afegir-les). */
export interface ImportSource {
  kind: SpotifyKind | "search"
  name: string
  count: number
  truncated: boolean
}

export type ProposalStatus = "pending" | "approved" | "rejected" | "cancelled"

/** Una proposta tal com la dona `GET /api/admin/proposals`. */
export interface AdminProposal {
  id: number
  status: ProposalStatus
  source: "user" | "admin"
  title: string
  artist: string
  album: string | null
  year: number | null
  language: string | null
  duration_s: number | null
  spotify_id: string | null
  spotify_url: string | null
  image_url: string | null
  youtube_url: string | null
  notes: string | null
  error: string | null
  created_at: string | null
  reviewed_at: string | null
  proposer_name: string | null
  proposer_avatar: string | null
  job: { id: number; status: string; error: string | null; song_href: string | null } | null
  /** Només a les pendents: candidats de YouTube (null = encara no s'han buscat). */
  match: ProposalMatch | null
  /** Només a les pendents: si la cançó ja existeix o ja és a la cua (calculat ara). */
  checks: {
    duplicate_song_id: number | null
    queued_job: { id: number; status: string } | null
    existing_jobs: Record<string, { id: number; status: string }>
  } | null
}

/** Resultat de crear propostes (`POST /api/admin/proposals`). */
export type CreateResult =
  | { status: "created"; id: number }
  | { status: "exists"; song_id: number }
  | { status: "pending"; id: number }
  | { status: "queued"; job_id: number }
