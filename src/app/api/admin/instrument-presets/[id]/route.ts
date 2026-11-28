import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { deletePreset, updatePreset } from "@/db/queries/instrumentPresets"
import { updatePresetSchema } from "@/lib/schemas/accompaniment"
import type { PresetDef } from "@/lib/player/instrumentPresets"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }

/**
 * PUT /api/admin/instrument-presets/[id] — `{ name?, def? }`. Amb `def`, també es reescriuen els
 * estils enllaçats; retorna el preset i quants estils han canviat.
 */
export async function PUT(request: Request, { params }: Ctx) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult
    const { id } = await params
    const parsed = updatePresetSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    const res = updatePreset(id, { name: parsed.data.name, def: parsed.data.def as PresetDef | undefined }, user.id)
    if (!res) return NextResponse.json({ error: "Preset no trobat" }, { status: 404 })
    logEvent({ type: "admin_action", request, userId: user.id, metadata: { action: "presets.update", target_id: id }, status: 200 })
    return NextResponse.json(res)
  } catch (err) {
    console.error("[PUT /api/admin/instrument-presets/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/** DELETE /api/admin/instrument-presets/[id] — esborra el preset; els estils el desenllacen. */
export async function DELETE(request: Request, { params }: Ctx) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult
    const { id } = await params
    const res = deletePreset(id)
    if (!res) return NextResponse.json({ error: "Preset no trobat" }, { status: 404 })
    logEvent({ type: "admin_action", request, userId: user.id, metadata: { action: "presets.delete", target_id: id }, status: 200 })
    return NextResponse.json({ ok: true, ...res })
  } catch (err) {
    console.error("[DELETE /api/admin/instrument-presets/[id]]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
