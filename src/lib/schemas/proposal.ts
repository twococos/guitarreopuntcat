import { z } from "zod"
import type { ScoredCandidate } from "@/lib/youtube/match"

/**
 * Propostes de cançons: només metadades i enllaços. Aprovar-ne una encua una
 * feina `new` del transcriptor (vegeu src/db/queries/proposals.ts).
 */

/** Vídeos de YouTube candidats d'una proposta, tal com els desa el servidor. */
export interface ProposalMatch {
  candidates: ScoredCandidate[]
  youtube_error: boolean
  matched_at: string
}

/** Usuari: proposa una cançó triada d'entre els resultats de Spotify. */
export const userProposalSchema = z.object({
  spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/),
})

const YOUTUBE_RE = /^https?:\/\/([^/]+\.)?(youtube\.com|youtu\.be)\//

/** Una proposta que afegeix l'admin (des de Spotify o d'un enllaç de YouTube). */
export const adminProposalSchema = z.object({
  title: z.string().trim().min(1).max(300),
  artist: z.string().trim().min(1).max(300),
  album: z.string().trim().max(300).nullable().optional(),
  year: z.number().int().min(1000).max(2100).nullable().optional(),
  language: z.string().max(10).nullable().optional(),
  duration_s: z.number().positive().max(36000).nullable().optional(),
  spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/).nullable().optional(),
  spotify_url: z.string().url().max(300).nullable().optional(),
  image_url: z.string().url().max(500).nullable().optional(),
  youtube_url: z.string().regex(YOUTUBE_RE, "URL de YouTube no vàlida").nullable().optional(),
})

export type NewProposal = z.infer<typeof adminProposalSchema>

export const adminProposalsBodySchema = z.object({
  proposals: z.array(adminProposalSchema).min(1).max(1000),
})

export const MATCH_BATCH_MAX = 5

export const proposalMatchBodySchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(MATCH_BATCH_MAX),
})

export const proposalPatchSchema = z.union([
  z.object({ action: z.literal("video"), youtube_url: z.string().regex(YOUTUBE_RE, "URL de YouTube no vàlida") }),
  z.object({ action: z.literal("reject"), notes: z.string().trim().max(1000).default("") }),
])

export const proposalApproveSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(1000),
  language: z.string().max(10).nullable().default(null),
  priority: z.boolean().default(false),
})

/** Admin: descarta propostes (les de l'admin s'esborren; les dels usuaris es rebutgen). */
export const proposalDiscardSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(1000),
})

/** Resoldre un enllaç de Spotify (cançó, llista, àlbum o artista) a la pestanya Propostes. */
export const resolveBodySchema = z.object({ input: z.string().trim().min(1).max(500) })
