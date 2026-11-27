import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { enqueueDebugUpdate } from "@/db/queries/transcriptions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/admin/depurador/songs/[id]/reprocess — encua una actualització de la cançó al principi
 * de la cua: el worker que la faci en pujarà la traça amb el codi de la seva versió.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const id = Number((await params).id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "ID invàlid" }, { status: 400 })
    const status = enqueueDebugUpdate(id, auth.user.id)
    if (status === "unavailable") {
      return NextResponse.json({ error: "No es pot reprocessar: la cançó no té anàlisi o vídeo de YouTube" }, { status: 409 })
    }
    return NextResponse.json({
      status,
      message: status === "active"
        ? "Aquesta cançó ja té una feina a la cua o en curs: quan acabi, recarrega la cançó."
        : "Encuada al principi de la cua: quan un worker l'acabi, recarrega la cançó.",
    })
  } catch (err) {
    console.error("[POST /api/admin/depurador/songs/[id]/reprocess]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
