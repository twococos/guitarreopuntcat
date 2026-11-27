import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { proposalMatchBodySchema } from "@/lib/schemas/proposal"
import { getProposal, listProposalsForAdmin } from "@/db/queries/proposals"
import { matchProposal } from "@/lib/proposals/match.server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Propostes que es processen alhora (cada una fa 1-2 cerques a YouTube i potser una crida a Spotify). */
const CONCURRENCY = 3

/**
 * POST /api/admin/proposals/match `{ids}` — busca els vídeos de YouTube de
 * propostes pendents (lots petits, perquè la llista es vagi omplint) i els desa.
 * Respon les propostes ja actualitzades.
 */
export async function POST(req: Request) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const parsed = proposalMatchBodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    const rows = parsed.data.ids
      .map((id) => getProposal(id))
      .filter((p): p is NonNullable<typeof p> => p !== null && p.status === "pending")
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, rows.length) }, async () => {
        while (next < rows.length) await matchProposal(rows[next++])
      }),
    )
    const ids = new Set(rows.map((r) => r.id))
    return NextResponse.json({ proposals: listProposalsForAdmin("pending").filter((p) => ids.has(p.id)) })
  } catch (err) {
    console.error("[POST /api/admin/proposals/match]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
