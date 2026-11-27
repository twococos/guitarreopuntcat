import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { proposalDiscardSchema } from "@/lib/schemas/proposal"
import { discardProposals } from "@/db/queries/proposals"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/admin/proposals/discard `{ids}` — treu propostes pendents de la
 * llista: les afegides per un admin s'esborren; les dels usuaris es rebutgen.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const parsed = proposalDiscardSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    return NextResponse.json({ removed: discardProposals(parsed.data.ids, auth.user.id) })
  } catch (err) {
    console.error("[POST /api/admin/proposals/discard]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
