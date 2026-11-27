import { gunzipSync } from "node:zlib"
import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { debugSong } from "@/db/queries/transcriptions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * GET /api/admin/depurador/songs/[id] — el que mostra el depurador d'una cançó: la cançó, l'anàlisi
 * vigent (format compacte), el content del transcriptor i la traça del postprocés que va pujar el
 * worker (`trace`, null si l'anàlisi és d'abans que els workers la pugessin). 404 sense anàlisi.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const id = Number((await params).id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "ID invàlid" }, { status: 400 })
    const song = debugSong(id)
    if (!song) return NextResponse.json({ error: "La cançó no té cap anàlisi" }, { status: 404 })
    const { trace_gz, ...rest } = song
    let trace: unknown = null
    if (trace_gz) {
      try {
        trace = JSON.parse(gunzipSync(trace_gz).toString("utf-8"))
      } catch (err) {
        console.error(`[GET /api/admin/depurador/songs/${id}] traça il·legible`, err)
      }
    }
    return NextResponse.json({ ...rest, trace })
  } catch (err) {
    console.error("[GET /api/admin/depurador/songs/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
