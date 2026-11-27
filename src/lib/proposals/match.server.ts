import "server-only"
import type { SongProposal } from "@/db/schema"
import { setProposalMatch } from "@/db/queries/proposals"
import type { ProposalMatch } from "@/lib/schemas/proposal"
import { isSpotifyConfigured } from "@/lib/spotify/client.server"
import { getTrack } from "@/lib/spotify/resolve.server"
import { cleanTrackTitle } from "@/lib/spotify/url"
import { findYoutubeMatch } from "@/lib/youtube/search.server"

/**
 * Busca els vídeos de YouTube candidats d'una proposta i els desa (el millor
 * queda triat si no n'hi havia cap). Les cançons de llistes i artistes de
 * Spotify (reproductor incrustat) no porten àlbum ni any: s'omplen ara.
 */
export async function matchProposal(p: SongProposal): Promise<void> {
  const meta: { album?: string | null; year?: number | null; image_url?: string | null } = {}
  if (p.spotifyId && p.album === null && isSpotifyConfigured()) {
    const track = await getTrack(p.spotifyId)
    if (track) {
      meta.album = track.album ? cleanTrackTitle(track.album) : null
      meta.year = track.year
      meta.image_url = track.image_url
    }
  }
  const found = await findYoutubeMatch({
    title: p.title,
    artists: [p.artist],
    duration_ms: Math.round((p.durationS ?? 0) * 1000),
  })
  const match: ProposalMatch = {
    candidates: found.candidates,
    youtube_error: found.error,
    matched_at: new Date().toISOString(),
  }
  setProposalMatch(p.id, match, meta)
}
