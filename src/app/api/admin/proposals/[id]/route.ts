import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { proposalPatchSchema } from "@/lib/schemas/proposal"
import { rejectProposals, setProposalVideo } from "@/db/queries/proposals"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * PATCH /api/admin/proposals/[id]
 *   · `{action: "video", youtube_url}`: canvia el vídeo que es transcriurà.
 *   · `{action: "reject", notes}`: la rebutja (el motiu el veu qui l'ha proposada).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const id = Number((await params).id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "ID invàlid" }, { status: 400 })
    const parsed = proposalPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })

    if (parsed.data.action === "video") {
      if (!setProposalVideo(id, parsed.data.youtube_url)) {
        return NextResponse.json({ error: "Proposta no trobada o ja revisada" }, { status: 404 })
      }
      return NextResponse.json({ ok: true })
    }

    if (rejectProposals([id], auth.user.id, parsed.data.notes) === 0) {
      return NextResponse.json({ error: "Proposta no trobada o ja revisada" }, { status: 404 })
    }
    logEvent({ type: "proposal_reject", request, userId: auth.user.id, metadata: { proposal_id: id }, status: 200 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error("[PATCH /api/admin/proposals/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
