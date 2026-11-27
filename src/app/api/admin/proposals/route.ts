import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { adminProposalsBodySchema } from "@/lib/schemas/proposal"
import { createProposals, listProposalsForAdmin } from "@/db/queries/proposals"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const STATUSES = ["pending", "approved", "rejected", "cancelled", "all"] as const
type StatusFilter = (typeof STATUSES)[number]

/** GET /api/admin/proposals?status= — pendents per defecte (amb candidats i comprovacions). */
export async function GET(req: Request) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const raw = new URL(req.url).searchParams.get("status") ?? "pending"
    const status: StatusFilter = (STATUSES as readonly string[]).includes(raw) ? (raw as StatusFilter) : "pending"
    return NextResponse.json({ proposals: listProposalsForAdmin(status) })
  } catch (err) {
    console.error("[GET /api/admin/proposals]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/**
 * POST /api/admin/proposals `{proposals: [...]}` — l'admin afegeix propostes
 * (cançons de Spotify o enllaços de YouTube amb metadades). Respon el resultat
 * de cada una, en el mateix ordre: `created`, `exists`, `pending` o `queued`.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const parsed = adminProposalsBodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    const results = createProposals(parsed.data.proposals, auth.user.id, "admin")
    const created = results.filter((r) => r.status === "created").length
    if (created > 0) {
      logEvent({
        type: "admin_action",
        request,
        userId: auth.user.id,
        metadata: { action: "proposals.add", count: created },
        status: 200,
      })
    }
    return NextResponse.json({ results })
  } catch (err) {
    console.error("[POST /api/admin/proposals]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
