import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/session"
import { cancelProposal } from "@/db/queries/proposals"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/proposals/[id]/cancel — l'usuari retira una proposta seva encara pendent. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authResult = await requireAuth()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult

    const id = Number((await params).id)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "ID invàlid" }, { status: 400 })
    }
    if (!cancelProposal(id, user.id)) {
      return NextResponse.json({ error: "Proposta no trobada o ja revisada" }, { status: 404 })
    }
    logEvent({ type: "proposal_cancel", request, userId: user.id, metadata: { proposal_id: id }, status: 200 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error("[POST /api/proposals/[id]/cancel]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
