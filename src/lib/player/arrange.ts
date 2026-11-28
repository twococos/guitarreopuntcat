/**
 * src/lib/player/arrange.ts — Cronologia + estil → notes a tocar.
 *
 * Cada compàs fa servir el patró assignat a la seva secció (`sectionPatterns`, calculat amb el
 * `sectionMap` de l'estil; vegeu styleModel.ts), i el comptador de compassos del patró torna a
 * començar a cada secció. Abans d'una frontera de secció hi pot anar un fill (el que va cap al
 * patró de la secció següent; si n'hi ha diversos, van rotant; només substitueix les pistes que el
 * fill toca), al primer temps de la secció nova un crash, i l'últim acord es pot deixar sonar.
 *
 * Les franges de cada pulsació s'interpolen dins la pulsació real (segueix les acceleracions); el
 * swing retarda les senars. Els canvis d'acord es quantitzen a la franja més propera; si la pista
 * no hi té cap nota, s'hi toca el seu carril de farciment (si en té). Amb l'empremta de groove de
 * l'anàlisi, la intensitat de cada franja es barreja amb l'accent mesurat.
 *
 * Guitarres monofòniques per corda, baix monofònic, teclat per nota (un acord nou apaga l'anterior).
 * Pur (aleatorietat amb llavor fixa).
 */

import { transposeChord } from "../transpose"
import { soundForLane } from "./drumCatalog"
import {
  activeTracks,
  defaultVel,
  fillsFor,
  patternById,
  patternForSlot,
  stepsPerBar,
  type Pattern,
  type Step,
  type StyleDef,
  type TrackId,
} from "./styleModel"
import type { Pulse, Timeline, TimedChord } from "./timeline"
import {
  bassMidi,
  chordDegrees,
  keysVoicing,
  lowStrings,
  parseChord,
  topStrings,
  voicingFor,
  type ParsedChord,
  type Voicing,
} from "./voicings"

export type Track = TrackId | "click"
export type Sound =
  | "pluck" | "steel" | "pluckEl" | "mute"
  | "bass" | "bassSample"
  | "piano" | "epiano" | "organ" | "pad"
  | "drum"
  | "click" | "clickStrong"

export interface NoteEvent {
  /** ms de l'àudio original. */
  t: number
  track: Track
  sound: Sound
  midi: number
  vel: number
  /** ms que sona abans d'apagar-la (la cua natural pot ser més curta). */
  dur: number
  /** Atac brillant (pua, rasgueig) o suau (dits). */
  bright: boolean
  /** Bateria: fila (carril) i so del catàleg (drumCatalog.ts). */
  piece?: string
  sample?: string
  /** Guitarres: corda (0 = 6a). */
  string?: number
  /** Guitarres: nota apagada (palm mute, rasguejos curts): l'elèctrica fa servir les mostres curtes. */
  short?: boolean
}

/** Empremta de groove del transcriptor: una fila de compàs per banda, valors 0-1. */
export interface Groove {
  slots_per_beat: number
  low: number[]
  mid: number[]
  high: number[]
}

export interface ArrangeOptions {
  style: StyleDef
  /** Semitons que se sumen als acords de la cronologia (to del content) per fer-los sonar. */
  pitchShift: number
  groove?: Groove | null
  /** Patró (id) de cada secció de `tl.sections` (mateix índex). Sense, el de l'estrofa. */
  sectionPatterns?: readonly string[]
}

const RING_MS = 2600
const BASS_RING_MS = 1800
const KEYS_RING_MS = 4000
const DAMP_MS = 25
const FREE_RING_MS = 6000
const DRUM_DUR: Partial<Record<string, number>> = { crash: 2500, ride: 1500, hho: 700 }

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Slot {
  t: number
  dur: number
  pulse: Pulse
  /** Índex del compàs dins `bars`. */
  bar: number
  /** Franja dins el compàs del patró. */
  step: number
  /** Posició dins el compàs, 0-1 (per a l'empremta de groove). */
  frac: number
}

interface Bar {
  start: number
  dur: number
  firstSlot: number
  /** Secció: índex a `tl.sections`, -1 abans de la primera, -2 la cua després de l'última. */
  group: number
  /** Patró (id). */
  pat: string
  /** Compàs dins el grup (per al patró de diversos compassos). */
  inGroup: number
  /** Compassos que falten fins al final del grup (0 = l'últim). */
  toEnd: number
}

function buildSlots(pulses: Pulse[], style: StyleDef): { slots: Slot[]; bars: Bar[] } {
  const slots: Slot[] = []
  const bars: Bar[] = []
  const { sub } = style
  const evenSub = sub % 2 === 0
  let lastBarNo: number | null = null
  for (const p of pulses) {
    if (lastBarNo === null || p.bar !== lastBarNo) {
      bars.push({ start: p.t, dur: 0, firstSlot: slots.length, group: -1, pat: "", inGroup: 0, toEnd: 0 })
      lastBarNo = p.bar
    }
    const bar = bars[bars.length - 1]
    bar.dur += p.dur
    const pos = p.inBar % style.pulses
    for (let k = 0; k < sub; k++) {
      const dur = p.dur / sub
      const swing = evenSub && k % 2 === 1 ? style.swing * dur : 0
      slots.push({
        t: p.t + dur * k + swing,
        dur,
        pulse: p,
        bar: bars.length - 1,
        step: pos * sub + k,
        frac: (p.inBar + k / sub) / Math.max(p.perBar, 1),
      })
    }
  }
  return { slots, bars }
}

/** Secció i patró de cada compàs, i posició dins el grup. */
function assignSections(bars: Bar[], tl: Timeline, style: StyleDef, pats: readonly string[] | undefined) {
  const sections = tl.sections
  const lastEnd = sections.length ? sections[sections.length - 1].end : Infinity
  const outro = patternForSlot(style, "_end")
  const start = patternForSlot(style, "_start")?.id ?? ""
  const fallback = patternForSlot(style, "Estrofa")?.id ?? ""
  let k = -1
  for (const bar of bars) {
    const mid = bar.start + bar.dur / 2
    while (k + 1 < sections.length && sections[k + 1].start <= mid) k++
    if (outro && sections.length && bar.start >= lastEnd) {
      bar.group = -2
      bar.pat = outro.id
    } else {
      bar.group = k
      const own = k >= 0 ? pats?.[k] : undefined
      bar.pat = k < 0 ? start : own && patternById(style, own)?.kind === "main" ? own : fallback
    }
  }
  for (let i = 0; i < bars.length; i++) {
    bars[i].inGroup = i > 0 && bars[i - 1].group === bars[i].group ? bars[i - 1].inGroup + 1 : 0
  }
  for (let i = bars.length - 1; i >= 0; i--) {
    bars[i].toEnd = i + 1 < bars.length && bars[i + 1].group === bars[i].group ? bars[i + 1].toEnd + 1 : 0
  }
}

/** Esdeveniments d'un patró indexats per franja absoluta (compàs · franges + franja). */
const stepIndex = new WeakMap<Pattern, Map<number, Step[]>>()
function stepsAt(p: Pattern, abs: number): Step[] {
  let idx = stepIndex.get(p)
  if (!idx) {
    idx = new Map()
    for (const e of p.events) {
      const list = idx.get(e.step)
      if (list) list.push(e)
      else idx.set(e.step, [e])
    }
    stepIndex.set(p, idx)
  }
  return idx.get(abs) ?? []
}

function soundOf(style: StyleDef, track: TrackId): Sound {
  const timbre = style.tracks[track]?.timbre
  switch (track) {
    case "acoustic": return timbre === "nylon" ? "pluck" : "steel"
    case "electric": return "pluckEl"
    case "keys": return timbre === "epiano" || timbre === "pad" ? timbre : timbre?.startsWith("organ") ? "organ" : "piano"
    case "bass": return timbre === "synth" ? "bass" : "bassSample"
    case "drums": return "drum"
  }
}

export function arrange(tl: Timeline, opts: ArrangeOptions): NoteEvent[] {
  const style = opts.style
  const rand = mulberry32(0x5eed)
  const jitter = (ms: number) => (rand() - 0.5) * 2 * ms
  const humanVel = () => 1 + (rand() - 0.5) * 2 * style.humanize.vel
  const events: NoteEvent[] = []
  const sounding = (c: TimedChord | null) => (c?.label ? transposeChord(c.label, opts.pitchShift) : null)
  const tracks = activeTracks(style)
  const sounds = Object.fromEntries(tracks.map((t) => [t, soundOf(style, t)])) as Record<TrackId, Sound>
  const nylon = style.tracks.acoustic?.timbre === "nylon"
  const shift = (t: TrackId) => (style.tracks[t]?.octave ?? 0) * 12
  const kit = style.tracks.drums?.timbre ?? "kit"
  const drumSounds = new Map<string, string>()
  const drumSoundOf = (lane: string) => {
    let id = drumSounds.get(lane)
    if (!id) {
      id = soundForLane(kit, lane, style.tracks.drums?.pieces?.[lane]?.sound).id
      drumSounds.set(lane, id)
    }
    return id
  }

  // ── Estat de les veus ──
  const strings: Record<"acoustic" | "electric", (NoteEvent | null)[]> = {
    acoustic: [null, null, null, null, null, null],
    electric: [null, null, null, null, null, null],
  }
  let lastBass: NoteEvent | null = null
  let keysOn: NoteEvent[] = []
  let lastHho: NoteEvent | null = null
  let lastKeysVoicing: number[] | null = null
  let curKeys: number[] | null = null

  const cut = (ev: NoteEvent | null, t: number) => {
    if (ev && ev.t + ev.dur > t) ev.dur = Math.max(t - ev.t, DAMP_MS)
  }
  const dampGuitar = (track: "acoustic" | "electric", t: number) => strings[track].forEach((ev) => cut(ev, t))
  const dampKeys = (t: number) => {
    keysOn.forEach((ev) => cut(ev, t))
    keysOn = []
  }
  const dampAll = (t: number) => {
    dampGuitar("acoustic", t)
    dampGuitar("electric", t)
    dampKeys(t)
    cut(lastBass, t)
  }

  const pluck = (
    track: "acoustic" | "electric",
    t: number,
    string: number,
    midi: number,
    vel: number,
    bright: boolean,
    dur = RING_MS,
    short = false,
  ) => {
    cut(strings[track][string], t)
    const ev: NoteEvent = { t, track, sound: sounds[track], midi: midi + shift(track), vel: Math.min(vel, 1), dur, bright, string }
    if (short) ev.short = true
    events.push(ev)
    strings[track][string] = ev
  }

  /** Rasgueig: `list` de greu a aguda; avall les toca en aquest ordre, amunt al revés. */
  const strum = (
    track: "acoustic" | "electric",
    t: number,
    v: Voicing,
    list: number[],
    up: boolean,
    vel: number,
    slotDur: number,
    short: boolean,
    dur = RING_MS,
  ) => {
    const order = up ? [...list].reverse() : list
    const spread = Math.min(up ? 9 : 12, slotDur * 0.12)
    const d = short ? Math.max(slotDur * 0.55, 60) : dur
    const bright = !(track === "acoustic" && nylon)
    order.forEach((s, k) => {
      const midi = v.strings[s]
      if (midi === null) return
      // Les primeres cordes que toca la pua sonen una mica més fort
      pluck(track, t + k * spread, s, midi, vel * (1 - k * 0.04), bright, d, short)
    })
  }

  const playGuitar = (
    track: "acoustic" | "electric",
    lane: string,
    t: number,
    v: Voicing,
    slotDur: number,
    vel: number,
    ring = RING_MS,
  ) => {
    switch (lane) {
      case "D": return strum(track, t, v, lowStrings(v, 6), false, vel, slotDur, false, ring)
      case "d": return strum(track, t, v, topStrings(v, 4), false, vel, slotDur, false, ring)
      case "U": return strum(track, t, v, topStrings(v, 4), true, vel, slotDur, false, ring)
      case "u": return strum(track, t, v, topStrings(v, 3), true, vel, slotDur, false, ring)
      case "P": case "p": return strum(track, t, v, lowStrings(v, 3), false, vel, slotDur, true)
      case "S": return strum(track, t, v, topStrings(v, 4), false, vel, slotDur, true)
      case "s": return strum(track, t, v, topStrings(v, 4), true, vel, slotDur, true)
      case "M": {
        // Palm mute: les tres greus, curtes i fosques
        const d = Math.max(slotDur * 0.5, 50)
        lowStrings(v, 3).forEach((s, k) => {
          const midi = v.strings[s]
          if (midi !== null) pluck(track, t + k * 4, s, midi, vel * 0.9, false, d, true)
        })
        return
      }
      case "X": {
        dampGuitar(track, t)
        events.push({ t, track, sound: "mute", midi: 0, vel, dur: 60, bright: true })
        return
      }
      case "B": case "A": {
        const s = lane === "B" ? v.root : v.alt
        const midi = v.strings[s]
        if (midi !== null) pluck(track, t, s, midi, vel, false, ring)
        return
      }
      case "1": case "2": case "3": {
        const top = topStrings(v, 3)
        const s = top[Number(lane) - 1 - (3 - top.length)]
        const midi = s === undefined ? null : v.strings[s]
        if (s !== undefined && midi !== null) pluck(track, t, s, midi, vel, false, ring)
        return
      }
      case "T": case "C": {
        const list = lane === "C" ? [v.root, ...topStrings(v, 3)] : topStrings(v, 3)
        for (const s of list) {
          const midi = v.strings[s]
          if (midi !== null) pluck(track, t + jitter(3), s, midi, vel, false, ring)
        }
        return
      }
      case "_": return dampGuitar(track, t)
    }
  }

  const keyNote = (t: number, note: number, vel: number, dur: number) => {
    const midi = note + shift("keys")
    // Mateixa nota: talla l'anterior
    for (const ev of keysOn) if (ev.midi === midi) cut(ev, t)
    const ev: NoteEvent = { t, track: "keys", sound: sounds.keys, midi, vel: Math.min(vel, 1), dur, bright: false }
    events.push(ev)
    keysOn = keysOn.filter((e) => e.t + e.dur > t)
    keysOn.push(ev)
  }

  const playKeys = (lane: string, t: number, chord: ParsedChord, bassPc: number, vel: number, dur: number) => {
    if (lane === "_") return dampKeys(t)
    if (lane === "chord") {
      if (!curKeys) return
      dampKeys(t)
      curKeys.forEach((m, k) => keyNote(t + k * 2, m, vel * (1 - k * 0.03), dur))
      return
    }
    if (lane === "low") {
      const r = 36 + ((bassPc - 0 + 12) % 12)
      keyNote(t, r, vel, dur)
      if (bassPc === chord.root) keyNote(t, r + 7, vel * 0.85, dur)
      return
    }
    // R 3 5 7, amb + per octava amunt (R+ 3++…)
    const up = (lane.match(/\+/g)?.length ?? 0) * 12
    const deg = chordDegrees(chord.quality)
    const base = lane.replace(/\+/g, "")
    const iv = base === "3" ? deg.third : base === "5" ? deg.fifth : base === "7" ? (deg.seventh ?? 12) : 0
    keyNote(t, 48 + chord.root + iv + up, vel, dur)
  }

  const bassNote = (t: number, midi: number, vel: number, dur = BASS_RING_MS) => {
    cut(lastBass, t)
    const ev: NoteEvent = { t, track: "bass", sound: sounds.bass, midi: midi + shift("bass"), vel: Math.min(vel, 1), dur, bright: false }
    events.push(ev)
    lastBass = ev
  }

  /** Arrel de l'acord següent si canvia dins `within` ms (per a la nota d'aproximació). */
  const nextBassPc = (after: number, within: number): number | null => {
    for (const c of tl.chords) {
      if (c.t <= after + 1) continue
      if (c.t > after + within) return null
      const label = sounding(c)
      const p = label ? parseChord(label) : null
      return p ? (p.bass ?? p.root) : null
    }
    return null
  }

  const playBass = (lane: string, t: number, chord: ParsedChord, v: Voicing, vel: number, dur: number | undefined, slot: Slot) => {
    const root = bassMidi(v.bassPc)
    const near = (n: number) => (n > 45 ? n - 12 : n)
    const deg = chordDegrees(chord.quality)
    const chordRoot = bassMidi(chord.root)
    switch (lane) {
      case "R": return bassNote(t, root, vel, dur)
      case "3": return bassNote(t, near(chordRoot + deg.third), vel, dur)
      case "5": return bassNote(t, near(chordRoot + deg.fifth), vel, dur)
      case "8": return bassNote(t, root + 12, vel, dur)
      case ">": {
        const pc = nextBassPc(slot.t, slot.pulse.dur * 1.5)
        if (pc === null) return bassNote(t, root, vel, dur)
        const target = bassMidi(pc)
        return bassNote(t, target - 1 >= 28 ? target - 1 : target + 1, vel, dur)
      }
      case "_": return cut(lastBass, t)
    }
  }

  const playDrum = (piece: string, t: number, vel: number) => {
    if (piece === "hhc") cut(lastHho, t)
    const ev: NoteEvent = {
      t, track: "drums", sound: "drum", midi: 0, vel: Math.min(vel, 1), dur: DRUM_DUR[piece] ?? 400, bright: false, piece,
      sample: drumSoundOf(piece),
    }
    events.push(ev)
    if (piece === "hho") lastHho = ev
  }

  // ── Estil lliure: un cop a cada canvi d'acord, i que soni ──
  if (style.feel === "free") {
    let prev: string | null = null
    for (const c of tl.chords) {
      const label = sounding(c)
      if (label === prev) continue
      prev = label
      dampAll(c.t)
      if (!label) continue
      const v = voicingFor(label)
      const chord = parseChord(label)
      if (!v || !chord) continue
      curKeys = keysVoicing(label, lastKeysVoicing)
      lastKeysVoicing = curKeys
      for (const track of tracks) {
        const vel = 0.72
        if (track === "acoustic" || track === "electric") {
          lowStrings(v, 6).forEach((s, k) => {
            const midi = v.strings[s]
            if (midi !== null) pluck(track, c.t + k * 30, s, midi, vel, track === "electric" || !nylon, FREE_RING_MS)
          })
        } else if (track === "keys") playKeys("chord", c.t, chord, v.bassPc, 0.6, FREE_RING_MS)
        else if (track === "bass") bassNote(c.t, bassMidi(v.bassPc), 0.7, FREE_RING_MS)
      }
    }
    addClicks(tl, events)
    return events.sort((a, b) => a.t - b.t)
  }

  // ── Estils amb patró ──
  const { slots, bars } = buildSlots(tl.pulses, style)
  if (slots.length === 0) return events
  assignSections(bars, tl, style, opts.sectionPatterns)
  const n = stepsPerBar(style)
  const fillMode = style.transitions.fillBefore
  const patterns = new Map(style.patterns.map((p) => [p.id, p]))
  const tracksOf = new Map(style.patterns.map((p) => [p.id, new Set(p.events.map((e) => e.track))]))

  // Compassos amb fill (fill i compàs del fill) i amb crash
  const fillBar = new Map<number, { fill: Pattern; bar: number }>()
  const crashBars = new Set<number>()
  const rotation = new Map<string, number>()
  bars.forEach((bar, i) => {
    if (i > 0 && bars[i - 1].group !== bar.group) crashBars.add(i)
    // A l'últim compàs de cada grup es tria el fill (si en toca) i s'estén enrere
    if (fillMode === "never" || bar.toEnd !== 0) return
    const after = bars[i + 1]
    if (!after) return
    if (fillMode === "pattern-change" && after.pat === bar.pat) return
    const cands = fillsFor(style, after.pat)
    if (cands.length === 0) return
    const k = rotation.get(after.pat) ?? 0
    rotation.set(after.pat, k + 1)
    const fill = cands[k % cands.length]
    const len = Math.min(fill.bars, bar.inGroup + 1)
    for (let j = 0; j < len; j++) fillBar.set(i - j, { fill, bar: fill.bars - 1 - j })
  })

  // Canvis d'acord quantitzats a la franja més propera
  const changeAt = new Map<number, TimedChord>()
  let s = 0
  for (const c of tl.chords) {
    while (s + 1 < slots.length && Math.abs(slots[s + 1].t - c.t) <= Math.abs(slots[s].t - c.t)) s++
    // Dos canvis a la mateixa franja: es queda l'últim
    changeAt.set(s, c)
  }

  // Final: l'últim acord es deixa sonar des de l'inici del seu últim compàs
  let ringSlot = -1
  let ringEnd = 0
  if (style.transitions.outroRing) {
    let li = -1
    for (let i = tl.chords.length - 1; i >= 0; i--) {
      if (tl.chords[i].label) {
        li = i
        break
      }
    }
    if (li >= 0) {
      const last = tl.chords[li]
      ringEnd = li + 1 < tl.chords.length ? tl.chords[li + 1].t : tl.duration
      let lastSlotOfChord = -1
      for (const [si, c] of changeAt) if (c === last) lastSlotOfChord = si
      let b = bars.findIndex((bar) => bar.start <= ringEnd - 1 && ringEnd - 1 < bar.start + bar.dur)
      if (b < 0) b = bars.length - 1
      ringSlot = Math.max(bars[b].firstSlot, lastSlotOfChord)
    }
  }

  const grooveRow = opts.groove?.mid?.length ? opts.groove.mid : null

  let current: TimedChord | null = null
  let prevLabel: string | null = null
  slots.forEach((slot, si) => {
    const change = changeAt.get(si)
    if (change) current = change
    const label = sounding(current)
    const isChange = label !== prevLabel
    // Després del final que es deixa sonar, el silenci no l'apaga (ja porta la seva durada)
    if (isChange && label === null && !(ringSlot >= 0 && si > ringSlot)) dampAll(slot.t)
    prevLabel = label
    if (!label) return
    if (ringSlot >= 0 && si > ringSlot && slot.t < ringEnd) return
    const v = voicingFor(label)
    const chord = parseChord(label)
    if (!v || !chord) return
    if (isChange) {
      dampGuitar("acoustic", slot.t)
      dampGuitar("electric", slot.t)
      dampKeys(slot.t)
      curKeys = keysVoicing(label, lastKeysVoicing)
      lastKeysVoicing = curKeys
    }

    let accent = 1
    if (grooveRow) {
      const gi = Math.round(slot.frac * grooveRow.length) % grooveRow.length
      accent = 0.6 + 0.4 * Math.min(Math.max(grooveRow[gi] ?? 0, 0), 1)
    }
    const t = slot.t + jitter(style.humanize.ms)

    // Final: un sol cop, que soni fins al silenci
    if (si === ringSlot) {
      const dur = Math.max(ringEnd - slot.t, 0) + 1500
      for (const track of tracks) {
        if (track === "acoustic" || track === "electric") strum(track, t, v, lowStrings(v, 6), false, 0.8, slot.dur, false, dur)
        else if (track === "keys") playKeys("chord", t, chord, v.bassPc, 0.6, dur)
        else if (track === "bass") bassNote(slot.t, bassMidi(v.bassPc), 0.8, dur)
        else if (track === "drums") {
          playDrum("kick", slot.t, 0.9)
          playDrum("crash", slot.t, 0.75)
        }
      }
      return
    }

    const bar = bars[slot.bar]
    const pat = patterns.get(bar.pat)
    const fb = fillBar.get(slot.bar)
    const patSteps = pat ? stepsAt(pat, (bar.inGroup % pat.bars) * n + slot.step) : []
    const fillSteps = fb ? stepsAt(fb.fill, fb.bar * n + slot.step) : []
    const fillTracks = fb ? tracksOf.get(fb.fill.id) : undefined
    const isCrash = si === bar.firstSlot && crashBars.has(slot.bar)

    for (const track of tracks) {
      const useFill = Boolean(fillTracks?.has(track))
      let steps = (useFill ? fillSteps : patSteps).filter((e) => e.track === track)
      const tdef = style.tracks[track]
      // Canvi d'acord on la pista no toca res: el seu farciment
      if (isChange && track !== "drums" && tdef?.fill && steps.length === 0) {
        steps = [{ step: slot.step, track, lane: tdef.fill, vel: defaultVel(tdef.fill) }]
      }
      for (const e of steps) {
        const vel = e.vel * accent * humanVel()
        const dur = e.len ? e.len * slot.dur * 0.98 : undefined
        if (track === "acoustic" || track === "electric") playGuitar(track, e.lane, t, v, slot.dur, vel, dur)
        else if (track === "keys") playKeys(e.lane, t, chord, v.bassPc, vel, dur ?? KEYS_RING_MS)
        else if (track === "bass") playBass(e.lane, slot.t, chord, v, vel, dur, slot)
        else playDrum(e.lane, slot.t + jitter(style.humanize.ms / 2), vel)
      }
      if (track === "drums" && isCrash && style.transitions.crashOnSection && !steps.some((e) => e.lane === "crash")) {
        playDrum("crash", slot.t, 0.7 * accent)
      }
    }
  })

  addClicks(tl, events)
  return events.sort((a, b) => a.t - b.t)
}

/** Clic a cada temps (la pista de clic es pot apagar a la mescla). */
function addClicks(tl: Timeline, events: NoteEvent[]) {
  for (const b of tl.beats) {
    events.push({
      t: b.t,
      track: "click",
      sound: b.downbeat ? "clickStrong" : "click",
      midi: 0,
      vel: b.downbeat ? 1 : 0.6,
      dur: 60,
      bright: false,
    })
  }
}

