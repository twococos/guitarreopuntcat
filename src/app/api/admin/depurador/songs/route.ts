import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { listDebugSongs } from "@/db/queries/transcriptions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * GET /api/admin/depurador/songs?q=&limit= — llista del depurador (public/depurador/): les cançons
 * amb anàlisi, de la més recent a la més antiga, i si tenen la traça del postprocés.
 */
export async function GET(req: Request) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  try {
    const url = new URL(req.url)
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 300, 1), 1000)
    return NextResponse.json({ songs: listDebugSongs(url.searchParams.get("q") ?? "", limit) })
  } catch (err) {
    console.error("[GET /api/admin/depurador/songs]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
