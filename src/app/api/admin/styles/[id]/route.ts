import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { deleteStyle, getStyle, hasStoredStyle, saveStyle, setStyleEnabled } from "@/db/queries/accompanimentStyles"
import { parseStyleDef } from "@/lib/schemas/accompaniment"
import { builtinStyle } from "@/lib/player/builtinStyles"
import { isStyleId } from "@/lib/player/styles"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }

/** GET /api/admin/styles/[id] — l'estil (i, si és un dels base, l'original, per comparar-lo). */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { id } = await params
    const style = getStyle(id)
    if (!style) return NextResponse.json({ error: "Estil no trobat" }, { status: 404 })
    return NextResponse.json({
      style,
      builtin: isStyleId(id),
      modified: isStyleId(id) && hasStoredStyle(id),
      original: isStyleId(id) ? builtinStyle(id) : null,
    })
  } catch (err) {
    console.error("[GET /api/admin/styles/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/** PUT /api/admin/styles/[id] — desa l'estil sencer `{ style }` (l'ID no canvia). */
export async function PUT(request: Request, { params }: Ctx) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult
    const { id } = await params
    if (!getStyle(id)) return NextResponse.json({ error: "Estil no trobat" }, { status: 404 })
    const body = (await request.json()) as { style?: unknown }
    const input = body.style && typeof body.style === "object" ? { ...(body.style as object), id } : body.style
    const parsed = parseStyleDef(input)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    saveStyle(id, parsed.style, user.id)
    logEvent({ type: "admin_action", request, userId: user.id, metadata: { action: "styles.save", target_id: id }, status: 200 })
    return NextResponse.json({ style: getStyle(id) })
  } catch (err) {
    console.error("[PUT /api/admin/styles/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/** PATCH /api/admin/styles/[id] — `{ enabled }`: mostra o amaga un estil nou al públic. */
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult
    const { id } = await params
    const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null
    if (typeof body?.enabled !== "boolean") return NextResponse.json({ error: "Falta «enabled»" }, { status: 400 })
    if (isStyleId(id)) return NextResponse.json({ error: "Els estils base surten sempre" }, { status: 400 })
    if (!setStyleEnabled(id, body.enabled)) return NextResponse.json({ error: "Estil no trobat" }, { status: 404 })
    logEvent({
      type: "admin_action",
      request,
      userId: user.id,
      metadata: { action: body.enabled ? "styles.enable" : "styles.disable", target_id: id },
      status: 200,
    })
    return NextResponse.json({ ok: true, enabled: body.enabled })
  } catch (err) {
    console.error("[PATCH /api/admin/styles/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/** DELETE /api/admin/styles/[id] — esborra un estil nou, o restaura l'original d'un de base. */
export async function DELETE(request: Request, { params }: Ctx) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult
    const { id } = await params
    if (!getStyle(id)) return NextResponse.json({ error: "Estil no trobat" }, { status: 404 })
    const { songs } = deleteStyle(id)
    logEvent({
      type: "admin_action",
      request,
      userId: user.id,
      metadata: { action: isStyleId(id) ? "styles.restore" : "styles.delete", target_id: id },
      status: 200,
    })
    return NextResponse.json({ ok: true, songs })
  } catch (err) {
    console.error("[DELETE /api/admin/styles/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
