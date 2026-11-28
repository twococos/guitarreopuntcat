import "server-only"
import { eq, sql } from "drizzle-orm"
import { db, schema } from "@/db/client"
import { builtinStyle, builtinStyles } from "@/lib/player/builtinStyles"
import { activeTracks, emptyStyle, normalizeStyle, type StyleDef } from "@/lib/player/styleModel"
import { isStyleId } from "@/lib/player/styles"

/**
 * Estils d'acompanyament (§24): els base (al codi, builtinStyles.ts), amb la versió modificada de
 * la BD si n'hi ha, i els nous creats a l'admin. Taula `accompaniment_styles`.
 */

function rows() {
  return db.select().from(schema.accompanimentStyles).all()
}

/** Estil d'una fila (amb l'ID i el nom de la fila, per si el JSON en porta uns altres). */
function fromRow(row: typeof schema.accompanimentStyles.$inferSelect): StyleDef {
  return normalizeStyle({ ...row.def, id: row.id, name: row.name })
}

/**
 * Tots els estils efectius: primer els base (en l'ordre de STYLE_IDS), després els nous per nom.
 * `includeHidden`: també els nous que l'admin ha amagat del públic.
 */
export function listStyles(includeHidden = true): StyleDef[] {
  const byId = new Map(rows().map((r) => [r.id, r]))
  const base = builtinStyles().map((b) => {
    const r = byId.get(b.id)
    return r ? fromRow(r) : b
  })
  const custom = [...byId.values()]
    .filter((r) => !isStyleId(r.id) && (includeHidden || r.enabled))
    .map(fromRow)
    .sort((a, b) => a.name.localeCompare(b.name, "ca"))
  return [...base, ...custom]
}

/** IDs dels estils nous amagats del públic. */
export function hiddenStyleIds(): string[] {
  return rows()
    .filter((r) => !isStyleId(r.id) && !r.enabled)
    .map((r) => r.id)
}

/** Mostra o amaga un estil nou al reproductor públic (els base surten sempre). */
export function setStyleEnabled(id: string, enabled: boolean): boolean {
  if (isStyleId(id)) return false
  const res = db
    .update(schema.accompanimentStyles)
    .set({ enabled, updatedAt: sql`datetime('now')` })
    .where(eq(schema.accompanimentStyles.id, id))
    .run()
  return res.changes > 0
}

export interface StyleListItem {
  id: string
  name: string
  builtin: boolean
  modified: boolean
  /** Surt al reproductor públic (els base, sempre). */
  enabled: boolean
  tracks: string[]
  updated_at: string | null
  songs: number
}

/** Llista per a la pestanya «Estils» de l'admin. */
export function listStylesForAdmin(): StyleListItem[] {
  const byId = new Map(rows().map((r) => [r.id, r]))
  const counts = new Map(
    db
      .select({ rhythm: schema.songs.rhythm, n: sql<number>`count(*)` })
      .from(schema.songs)
      .where(sql`${schema.songs.rhythm} IS NOT NULL`)
      .groupBy(schema.songs.rhythm)
      .all()
      .map((r) => [r.rhythm as string, Number(r.n)]),
  )
  return listStyles().map((st) => ({
    id: st.id,
    name: st.name,
    builtin: isStyleId(st.id),
    modified: isStyleId(st.id) && byId.has(st.id),
    enabled: isStyleId(st.id) || (byId.get(st.id)?.enabled ?? true),
    tracks: activeTracks(st),
    updated_at: byId.get(st.id)?.updatedAt ?? null,
    songs: counts.get(st.id) ?? 0,
  }))
}

export function getStyle(id: string): StyleDef | null {
  const row = db.select().from(schema.accompanimentStyles).where(eq(schema.accompanimentStyles.id, id)).get()
  if (row) return fromRow(row)
  return isStyleId(id) ? builtinStyle(id) : null
}

/** Hi ha fila a la BD (en un estil base: està modificat). */
export function hasStoredStyle(id: string): boolean {
  return Boolean(
    db.select({ id: schema.accompanimentStyles.id }).from(schema.accompanimentStyles).where(eq(schema.accompanimentStyles.id, id)).get(),
  )
}

export function styleExists(id: string): boolean {
  return getStyle(id) !== null
}

/** Desa un estil (base o nou) que ja existeix. */
export function saveStyle(id: string, def: StyleDef, userId: number): void {
  const value = normalizeStyle({ ...def, id })
  db.insert(schema.accompanimentStyles)
    .values({ id, name: value.name, def: value, updatedBy: userId })
    .onConflictDoUpdate({
      target: schema.accompanimentStyles.id,
      set: { name: value.name, def: value, updatedBy: userId, updatedAt: sql`datetime('now')` },
    })
    .run()
}

/** Crea un estil nou (de zero o copiant `from`). `exists` si l'ID ja és d'un altre. */
export function createStyle(id: string, name: string, from: string | undefined, userId: number): "ok" | "exists" | "no-source" {
  if (styleExists(id)) return "exists"
  let def: StyleDef
  if (from) {
    const src = getStyle(from)
    if (!src) return "no-source"
    def = { ...structuredClone(src), id, name }
  } else {
    def = emptyStyle(id, name)
  }
  db.insert(schema.accompanimentStyles).values({ id, name, def, updatedBy: userId }).run()
  return "ok"
}

/**
 * Esborra un estil nou (les cançons que el tenien fixat tornen al detectat) o, si és un dels base,
 * esborra la versió modificada (torna a l'original). Retorna les cançons afectades.
 */
export function deleteStyle(id: string): { songs: number } {
  return db.transaction((tx) => {
    tx.delete(schema.accompanimentStyles).where(eq(schema.accompanimentStyles.id, id)).run()
    if (isStyleId(id)) return { songs: 0 }
    const res = tx.update(schema.songs).set({ rhythm: null }).where(eq(schema.songs.rhythm, id)).run()
    return { songs: res.changes }
  })
}
