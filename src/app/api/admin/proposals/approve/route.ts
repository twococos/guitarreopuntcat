import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { proposalApproveSchema } from "@/lib/schemas/proposal"
import { approveProposals } from "@/db/queries/proposals"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/admin/proposals/approve `{ids, language, priority}` — aprova
 * propostes: n'encua la transcripció amb el vídeo triat. Les que no es poden
 * encuar continuen pendents amb l'error.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const parsed = proposalApproveSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    const { ids, language, priority } = parsed.data
    const results = approveProposals(ids, { language, priority }, auth.user.id)
    for (const r of results) {
      if (r.status !== "queued") continue
      logEvent({ type: "proposal_approve", request, userId: auth.user.id, metadata: { proposal_id: r.id }, status: 200 })
    }
    return NextResponse.json({ results })
  } catch (err) {
    console.error("[POST /api/admin/proposals/approve]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
