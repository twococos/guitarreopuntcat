import { NextResponse } from "next/server"
import { hiddenStyleIds, listStyles } from "@/db/queries/accompanimentStyles"
import { getSessionUser } from "@/lib/session"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * GET /api/player/styles — Estils d'acompanyament efectius (els base, amb les modificacions de
 * l'admin, i els nous), en format StyleDef (src/lib/player/styleModel.ts). Públic: el reproductor
 * el demana en obrir-se. Cache curta: un canvi de l'admin arriba en un minut.
 *
 * Els estils nous que l'admin ha amagat no hi surten, tret que qui ho demana sigui admin: llavors
 * hi són i `hidden` diu quins (per provar-los a les cançons abans de publicar-los).
 */
export async function GET() {
  try {
    const user = await getSessionUser()
    if (user?.role === "admin") {
      return NextResponse.json({ styles: listStyles(true), hidden: hiddenStyleIds() }, { headers: { "Cache-Control": "private, no-store" } })
    }
    return NextResponse.json(
      { styles: listStyles(false), hidden: [] },
      { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=600" } },
    )
  } catch (err) {
    console.error("[GET /api/player/styles]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
