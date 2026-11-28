/**
 * src/lib/player/instrumentPresets.ts — Presets d'instrument (taula `instrument_presets`).
 *
 * Un preset guarda el so d'una pista tal com l'ha deixat l'admin: timbre, nivell, octava, EQ i,
 * segons l'instrument, l'amplificador, l'orgue, el mute o les files de la bateria (so, nivell i
 * EQ de cada peça). No guarda el farciment (és de l'estil). Una pista que l'aplica en porta una
 * còpia i l'ID (`preset`): si s'actualitza el preset, es reescriuen tots els estils enllaçats; el
 * reproductor no ha de saber res dels presets.
 * Pur: el fan servir l'editor i l'API.
 */

import { normalizeTrack, type TrackDef, type TrackId } from "./styleModel"

/** Ajustos que guarda un preset: els d'una pista sense el farciment ni l'enllaç. */
export type PresetDef = Omit<TrackDef, "fill" | "preset">

export interface InstrumentPreset {
  id: string
  name: string
  track: TrackId
  def: PresetDef
  updated_at?: string | null
  /** Estils de la BD que hi estan enllaçats (llista de l'admin). */
  styles?: number
}

/** Ajustos d'una pista per desar-los com a preset (nets). */
export function presetFromTrack(track: TrackId, def: TrackDef): PresetDef {
  const { fill: _fill, preset: _preset, ...rest } = normalizeTrack(track, def)
  void _fill
  void _preset
  return rest
}

/** Pista amb els ajustos d'un preset (conserva el farciment de la pista) i enllaçada. */
export function applyPreset(def: TrackDef | undefined, preset: InstrumentPreset): TrackDef {
  const out: TrackDef = { ...structuredClone(presetFromTrack(preset.track, { ...preset.def })), preset: preset.id }
  if (def?.fill) out.fill = def.fill
  return out
}

/** Treu l'enllaç d'una pista (es queda amb els ajustos que té). */
export function unlinkPreset(def: TrackDef): TrackDef {
  const { preset: _preset, ...rest } = def
  void _preset
  return rest
}

/** JSON amb les claus ordenades (per comparar ajustos). */
function stable(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stable).join(",")}]`
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`
  }
  return JSON.stringify(x)
}

/** La pista sona exactament com el preset (sense tenir en compte el farciment). */
export function matchesPreset(track: TrackId, def: TrackDef, preset: InstrumentPreset): boolean {
  return stable(presetFromTrack(track, def)) === stable(presetFromTrack(preset.track, { ...preset.def }))
}

/** Slug per a l'ID d'un preset nou a partir del nom (`base`, `base-2`…). */
export function presetSlug(name: string, taken: ReadonlySet<string>): string {
  const slug =
    name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 26) || "preset"
  if (!taken.has(slug)) return slug
  for (let k = 2; ; k++) if (!taken.has(`${slug}-${k}`)) return `${slug}-${k}`
}
