import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { createStyle, listStylesForAdmin } from "@/db/queries/accompanimentStyles"
import { createStyleSchema } from "@/lib/schemas/accompaniment"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/admin/styles — llista dels estils per a la pestanya «Estils». */
export async function GET() {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    return NextResponse.json({ styles: listStylesForAdmin() })
  } catch (err) {
    console.error("[GET /api/admin/styles]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/** POST /api/admin/styles — crea un estil `{ id, name, from? }` (de zero o copiant `from`). */
export async function POST(request: Request) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult
    const parsed = createStyleSchema.safeParse(await request.json())
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    const { id, name, from } = parsed.data
    const result = createStyle(id, name, from, user.id)
    if (result === "exists") return NextResponse.json({ error: "Ja hi ha un estil amb aquest identificador" }, { status: 409 })
    if (result === "no-source") return NextResponse.json({ error: "L'estil d'origen no existeix" }, { status: 404 })
    logEvent({ type: "admin_action", request, userId: user.id, metadata: { action: "styles.create", target_id: id }, status: 201 })
    return NextResponse.json({ id }, { status: 201 })
  } catch (err) {
    console.error("[POST /api/admin/styles]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
