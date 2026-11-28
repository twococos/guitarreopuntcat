import "server-only"
import { eq, sql } from "drizzle-orm"
import { db, schema } from "@/db/client"
import { applyPreset, presetFromTrack, presetSlug, unlinkPreset, type InstrumentPreset, type PresetDef } from "@/lib/player/instrumentPresets"
import { TRACK_IDS, normalizeStyle, type StyleDef, type TrackDef, type TrackId } from "@/lib/player/styleModel"

/**
 * Presets d'instrument (§24): taula `instrument_presets`. Els estils en porten una còpia i l'ID;
 * actualitzar un preset reescriu els estils de la BD que hi estan enllaçats, i esborrar-lo els
 * desenllaça (es queden amb els ajustos).
 */

type Row = typeof schema.instrumentPresets.$inferSelect

const isTrack = (t: string): t is TrackId => (TRACK_IDS as readonly string[]).includes(t)

function fromRow(row: Row, styles?: number): InstrumentPreset | null {
  if (!isTrack(row.track)) return null
  return {
    id: row.id,
    name: row.name,
    track: row.track,
    def: presetFromTrack(row.track, { ...row.def }),
    updated_at: row.updatedAt,
    ...(styles !== undefined ? { styles } : {}),
  }
}

/** Estils de la BD (normalitzats), amb l'ID de la fila. */
function storedStyles(): StyleDef[] {
  return db
    .select()
    .from(schema.accompanimentStyles)
    .all()
    .map((r) => normalizeStyle({ ...r.def, id: r.id, name: r.name }))
}

/** Tots els presets, per instrument i nom, amb quants estils hi estan enllaçats. */
export function listPresets(): InstrumentPreset[] {
  const links = new Map<string, number>()
  for (const st of storedStyles()) {
    for (const t of TRACK_IDS) {
      const p = st.tracks[t]?.preset
      if (p) links.set(p, (links.get(p) ?? 0) + 1)
    }
  }
  return db
    .select()
    .from(schema.instrumentPresets)
    .all()
    .map((r) => fromRow(r, links.get(r.id) ?? 0))
    .filter((p): p is InstrumentPreset => p !== null)
    .sort((a, b) => TRACK_IDS.indexOf(a.track) - TRACK_IDS.indexOf(b.track) || a.name.localeCompare(b.name, "ca"))
}

export function getPreset(id: string): InstrumentPreset | null {
  const row = db.select().from(schema.instrumentPresets).where(eq(schema.instrumentPresets.id, id)).get()
  return row ? fromRow(row) : null
}

/** Crea un preset nou (l'ID surt del nom). */
export function createPreset(name: string, track: TrackId, def: PresetDef, userId: number): InstrumentPreset {
  const taken = new Set(db.select({ id: schema.instrumentPresets.id }).from(schema.instrumentPresets).all().map((r) => r.id))
  const id = presetSlug(name, taken)
  db.insert(schema.instrumentPresets)
    .values({ id, name, track, def: presetFromTrack(track, { ...def }), updatedBy: userId })
    .run()
  return getPreset(id)!
}

/** Reescriu la pista de cada estil de la BD enllaçada a `preset` (o la desenllaça). Retorna quants. */
function relink(presetId: string, update: (def: TrackDef) => TrackDef): number {
  let changed = 0
  for (const st of storedStyles()) {
    let touched = false
    const tracks = { ...st.tracks }
    for (const t of TRACK_IDS) {
      const def = tracks[t]
      if (def?.preset !== presetId) continue
      tracks[t] = update(def)
      touched = true
    }
    if (!touched) continue
    const value = normalizeStyle({ ...st, tracks })
    db.update(schema.accompanimentStyles)
      .set({ def: value, updatedAt: sql`datetime('now')` })
      .where(eq(schema.accompanimentStyles.id, st.id))
      .run()
    changed++
  }
  return changed
}

/**
 * Canvia el nom i/o els ajustos d'un preset. Amb ajustos nous, els estils enllaçats es reescriuen
 * (conserven el farciment). Retorna el preset i quants estils s'han actualitzat.
 */
export function updatePreset(
  id: string,
  patch: { name?: string; def?: PresetDef },
  userId: number,
): { preset: InstrumentPreset; styles: number } | null {
  const current = getPreset(id)
  if (!current) return null
  return db.transaction(() => {
    const def = patch.def ? presetFromTrack(current.track, { ...patch.def }) : current.def
    db.update(schema.instrumentPresets)
      .set({ name: patch.name ?? current.name, def, updatedBy: userId, updatedAt: sql`datetime('now')` })
      .where(eq(schema.instrumentPresets.id, id))
      .run()
    const preset = getPreset(id)!
    const styles = patch.def ? relink(id, (d) => applyPreset(d, preset)) : 0
    return { preset, styles }
  })
}

/** Esborra un preset; els estils enllaçats es queden amb els ajustos, sense enllaç. */
export function deletePreset(id: string): { styles: number } | null {
  if (!getPreset(id)) return null
  return db.transaction(() => {
    const styles = relink(id, (d) => unlinkPreset(d))
    db.delete(schema.instrumentPresets).where(eq(schema.instrumentPresets.id, id)).run()
    return { styles }
  })
}
