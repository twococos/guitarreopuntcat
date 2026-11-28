import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/session"
import { createPreset, listPresets } from "@/db/queries/instrumentPresets"
import { createPresetSchema } from "@/lib/schemas/accompaniment"
import type { PresetDef } from "@/lib/player/instrumentPresets"
import { logEvent } from "@/lib/analytics/logEvent"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/admin/instrument-presets — tots els presets d'instrument (§24). */
export async function GET() {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    return NextResponse.json({ presets: listPresets() })
  } catch (err) {
    console.error("[GET /api/admin/instrument-presets]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}

/** POST /api/admin/instrument-presets — desa un preset nou `{ name, track, def }`. */
export async function POST(request: Request) {
  try {
    const authResult = await requireAdmin()
    if (authResult instanceof NextResponse) return authResult
    const { user } = authResult
    const parsed = createPresetSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: "Dades invàlides" }, { status: 400 })
    const { name, track, def } = parsed.data
    const preset = createPreset(name, track, def as PresetDef, user.id)
    logEvent({ type: "admin_action", request, userId: user.id, metadata: { action: "presets.create", target_id: preset.id }, status: 201 })
    return NextResponse.json({ preset }, { status: 201 })
  } catch (err) {
    console.error("[POST /api/admin/instrument-presets]", err)
    return NextResponse.json({ error: "Error intern del servidor" }, { status: 500 })
  }
}
