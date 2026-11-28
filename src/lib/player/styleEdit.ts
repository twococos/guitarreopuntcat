/**
 * src/lib/player/styleEdit.ts — Operacions de l'editor d'estils sobre un StyleDef (pures).
 * Patrons (afegir, reanomenar, duplicar, esborrar), canvi de graella, pistes i files de bateria.
 */

import { DEFAULT_PERC_SOUND, PERC_LANES } from "./drumCatalog"
import {
  SECTION_SLOTS,
  newPatternId,
  stepsPerBar,
  type Pattern,
  type PatternKind,
  type SectionMap,
  type StyleDef,
  type TrackDef,
  type TrackId,
} from "./styleModel"

export function replacePattern(style: StyleDef, p: Pattern): StyleDef {
  return { ...style, patterns: style.patterns.map((x) => (x.id === p.id ? p : x)) }
}

/** Afegeix un patró buit (després de l'últim del mateix tipus). Retorna l'estil i l'ID nou. */
export function addPattern(style: StyleDef, kind: PatternKind, name: string): { style: StyleDef; id: string } {
  const id = newPatternId(style, name)
  const p: Pattern = { id, name, kind, bars: 1, events: [] }
  const lastSame = style.patterns.map((x) => x.kind).lastIndexOf(kind)
  const patterns = [...style.patterns]
  patterns.splice(lastSame >= 0 ? lastSame + 1 : patterns.length, 0, p)
  return { style: { ...style, patterns }, id }
}

export function renamePattern(style: StyleDef, id: string, name: string): StyleDef {
  return { ...style, patterns: style.patterns.map((p) => (p.id === id ? { ...p, name } : p)) }
}

export function duplicatePattern(style: StyleDef, id: string, name: string): { style: StyleDef; id: string } {
  const src = style.patterns.find((p) => p.id === id)
  if (!src) return { style, id }
  const nid = newPatternId(style, name)
  const copy: Pattern = { ...structuredClone(src), id: nid, name }
  const patterns = [...style.patterns]
  patterns.splice(style.patterns.indexOf(src) + 1, 0, copy)
  return { style: { ...style, patterns }, id: nid }
}

/**
 * Esborra un patró. Les seccions que hi apuntaven passen al primer patró main que queda, i els
 * fills que hi anaven el deixen de nomenar. No esborra l'últim patró main (retorna null).
 */
export function deletePattern(style: StyleDef, id: string): StyleDef | null {
  const p = style.patterns.find((x) => x.id === id)
  if (!p) return style
  const patterns = style.patterns.filter((x) => x.id !== id)
  const first = patterns.find((x) => x.kind === "main")
  if (!first) return null
  const sectionMap = { ...style.sectionMap } as SectionMap
  for (const slot of SECTION_SLOTS) {
    if (sectionMap[slot] === id) sectionMap[slot] = slot === "_end" ? "" : first.id
  }
  return {
    ...style,
    sectionMap,
    patterns: patterns.map((x) => (x.to?.includes(id) ? { ...x, to: x.to.filter((t) => t !== id) } : x)),
  }
}

/** Canvi de compassos d'un patró: es tallen les notes (i les durades) que queden fora. */
export function setPatternBars(style: StyleDef, p: Pattern, bars: number): Pattern {
  const total = bars * stepsPerBar(style)
  return {
    ...p,
    bars,
    events: p.events
      .filter((e) => e.step < total)
      .map((e) => (e.len && e.step + e.len > total ? { ...e, len: total - e.step } : e)),
  }
}

/** Canvi de pulsacions o franges: les notes es recol·loquen a la mateixa pulsació. */
export function regrid(style: StyleDef, pulses: number, sub: number): StyleDef {
  const oldN = stepsPerBar(style)
  const newN = pulses * sub
  const patterns = style.patterns.map((p) => {
    const events = p.events.flatMap((e) => {
      const bar = Math.floor(e.step / oldN)
      const within = e.step % oldN
      const pulse = Math.floor(within / style.sub)
      const k = within % style.sub
      if (pulse >= pulses) return []
      const step = bar * newN + pulse * sub + Math.floor((k * sub) / style.sub)
      return [{ ...e, step, ...(e.len ? { len: Math.max(1, Math.round((e.len * sub) / style.sub)) } : {}) }]
    })
    return { ...p, events }
  })
  return { ...style, pulses, sub, patterns }
}

/** Posa o treu una pista (treure-la treu també les seves notes de tots els patrons). */
export function setTrack(style: StyleDef, t: TrackId, def: TrackDef | null): StyleDef {
  const tracks = { ...style.tracks }
  if (def) tracks[t] = def
  else delete tracks[t]
  const patterns = def ? style.patterns : style.patterns.map((p) => ({ ...p, events: p.events.filter((e) => e.track !== t) }))
  return { ...style, tracks, patterns }
}

/** Afegeix una fila de percussió extra (la primera lliure). Null si ja n'hi ha 8. */
export function addPercLane(style: StyleDef): { style: StyleDef; lane: string } | null {
  const drums = style.tracks.drums
  if (!drums) return null
  const pieces = drums.pieces ?? {}
  const lane = PERC_LANES.find((l) => !pieces[l])
  if (!lane) return null
  return { style: { ...style, tracks: { ...style.tracks, drums: { ...drums, pieces: { ...pieces, [lane]: { sound: DEFAULT_PERC_SOUND } } } } }, lane }
}

/** Treu una fila de percussió extra i les seves notes. */
export function removePercLane(style: StyleDef, lane: string): StyleDef {
  const drums = style.tracks.drums
  if (!drums) return style
  const pieces = { ...(drums.pieces ?? {}) }
  delete pieces[lane]
  return {
    ...style,
    tracks: { ...style.tracks, drums: { ...drums, pieces } },
    patterns: style.patterns.map((p) => ({ ...p, events: p.events.filter((e) => !(e.track === "drums" && e.lane === lane)) })),
  }
}

/** Kit nou: les files fixes tornen al so del kit (es conserven nivells, EQ i les files extra). */
export function applyKit(style: StyleDef, kit: string): StyleDef {
  const drums = style.tracks.drums
  if (!drums) return style
  const pieces: TrackDef["pieces"] = {}
  for (const [lane, def] of Object.entries(drums.pieces ?? {})) {
    if (!def) continue
    if (lane.startsWith("perc")) pieces[lane] = def
    else {
      const { sound: _sound, ...rest } = def
      void _sound
      if (Object.keys(rest).length) pieces[lane] = rest
    }
  }
  return { ...style, tracks: { ...style.tracks, drums: { ...drums, timbre: kit, pieces } } }
}
