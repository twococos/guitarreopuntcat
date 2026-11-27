import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/session"
import { userProposalSchema } from "@/lib/schemas/proposal"
import {
  countPendingByUser,
  createProposals,
  listOwnProposals,
  MAX_PENDING_PER_USER,
} from "@/db/queries/proposals"
import { isSpotifyConfigured } from "@/lib/spotify/client.server"
import { getTrack } from "@/lib/spotify/resolve.server"
import { proposalFromTrack } from "@/lib/proposals/fromTrack"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/proposals — les propostes de qui ho demana (les retirades no hi surten). */
export async function GET() {
  try {
    const authResult = await requireAuth()
    if (authResult instanceof NextResponse) return authResult
    return NextResponse.json({ proposals: listOwnProposals(authResult.user.id) })
  } catch (err) {
    console.error("[GET /api/proposals]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/**
 * POST /api/proposals `{spotify_id}` — l'usuari proposa una cançó de Spotify.
 * Les metadades es tornen a llegir de Spotify (no es confia en el client).
 * Respon `{status: "created" | "exists" | "pending" | "queued", ...}`.
 */
export async function POST(request: Request) {
  try {
    const authResult = await requireAuth()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult

    const parsed = userProposalSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    if (!isSpotifyConfigured()) return NextResponse.json({ error: "Spotify no està configurat" }, { status: 503 })

    if (user.role !== "admin" && countPendingByUser(user.id) >= MAX_PENDING_PER_USER) {
      return NextResponse.json({ error: "too_many", max: MAX_PENDING_PER_USER }, { status: 429 })
    }

    const track = await getTrack(parsed.data.spotify_id)
    if (!track || track.artists.length === 0) {
      return NextResponse.json({ error: "No s'ha trobat la cançó a Spotify" }, { status: 404 })
    }

    const [outcome] = createProposals([proposalFromTrack(track)], user.id, user.role === "admin" ? "admin" : "user")
    if (outcome.status === "created") {
      logEvent({
        type: "proposal_create",
        request,
        userId: user.id,
        metadata: { proposal_id: outcome.id },
        status: 201,
      })
    }
    return NextResponse.json(outcome, { status: outcome.status === "created" ? 201 : 200 })
  } catch (err) {
    console.error("[POST /api/proposals]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
