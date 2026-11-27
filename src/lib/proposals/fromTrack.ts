import type { NewProposal } from "@/lib/schemas/proposal"
import { cleanTrackTitle, type SpotifyTrack } from "@/lib/spotify/url"

/** Metadades d'una proposta a partir d'una cançó de Spotify. Pur: servidor i navegador. */
export function proposalFromTrack(track: SpotifyTrack): NewProposal {
  return {
    title: cleanTrackTitle(track.title),
    artist: track.artists[0] ?? "",
    album: track.album ? cleanTrackTitle(track.album) : null,
    year: track.year,
    duration_s: track.duration_ms > 0 ? Math.round(track.duration_ms / 1000) : null,
    spotify_id: track.spotify_id,
    spotify_url: track.url,
    image_url: track.image_url,
  }
}
