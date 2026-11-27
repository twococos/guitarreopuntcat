import { NextResponse } from "next/server"
import { requireAuth } from "@/lib/session"
import { isSpotifyConfigured } from "@/lib/spotify/client.server"
import { searchTracks } from "@/lib/spotify/resolve.server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Cerques per usuari en una finestra de 10 minuts (els admins no tenen límit). */
const MAX_SEARCHES = 30
const WINDOW_MS = 10 * 60_000

// En memòria: només vol frenar abusos, no cal que sobrevisqui a un reinici
const recent = new Map<number, number[]>()

function allow(userId: number): boolean {
  const now = Date.now()
  const times = (recent.get(userId) ?? []).filter((t) => now - t < WINDOW_MS)
  if (times.length >= MAX_SEARCHES) {
    recent.set(userId, times)
    return false
  }
  times.push(now)
  recent.set(userId, times)
  if (recent.size > 5000) {
    for (const [k, v] of recent) if (v.every((t) => now - t >= WINDOW_MS)) recent.delete(k)
  }
  return true
}

/** GET /api/spotify/search?q= — cerca de cançons a Spotify per proposar-ne una (amb sessió). */
export async function GET(req: Request) {
  try {
    const authResult = await requireAuth()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult

    if (!isSpotifyConfigured()) return NextResponse.json({ configured: false, tracks: [] })
    const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 200)
    if (!q) return NextResponse.json({ configured: true, tracks: [] })
    if (user.role !== "admin" && !allow(user.id)) {
      return NextResponse.json({ error: "too_many" }, { status: 429 })
    }
    const tracks = await searchTracks(q)
    if (!tracks) return NextResponse.json({ error: "Spotify no ha respost" }, { status: 502 })
    return NextResponse.json({ configured: true, tracks })
  } catch (err) {
    console.error("[GET /api/spotify/search]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
