import { youtubeVideoId } from "@/lib/youtube"
import type { AdminProposal } from "./types"

/** Vídeo triat d'una proposta, si n'hi ha. */
export function chosenVideo(p: AdminProposal): string | null {
  return p.youtube_url ? youtubeVideoId(p.youtube_url) : null
}

/**
 * Una proposta és segura si el vídeo triat és el millor candidat amb confiança
 * alta (o l'ha donat l'admin) i la cançó no existeix ni és a la cua.
 */
export function isSafe(p: AdminProposal): boolean {
  const video = chosenVideo(p)
  if (!video || !p.checks || p.error) return false
  if (p.checks.duplicate_song_id !== null || p.checks.queued_job !== null || p.checks.existing_jobs[video]) return false
  if (!p.match) return p.source === "admin"
  const best = p.match.candidates[0]
  return best?.video_id === video && best.confidence === "high"
}
