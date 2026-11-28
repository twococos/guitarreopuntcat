/**
 * src/lib/player/styleModel.ts — Model dels estils d'acompanyament (v3).
 *
 * Un estil diu quins instruments toquen (pistes, amb timbre, nivell, octava, EQ i, a la bateria,
 * el so de cada fila) i què toquen: una llista de patrons amb nom. Els patrons «main» s'assignen
 * als tipus de secció del content (`sectionMap`); els «fill» sonen abans d'una frontera de secció,
 * i cadascun diu cap a quins patrons pot anar (`to`; buit = qualsevol). Cada patró té d'1 a 4
 * compassos; un compàs té `pulses × sub` franges. Els esdeveniments són dispersos:
 * { franja dins el patró, pista, carril, força, durada en franges }.
 *
 * Carrils (què toca la pista en aquella franja):
 *  - Guitarres (acoustic, electric): D d (avall: 6 / 4 cordes agudes), U u (amunt: 4 / 3),
 *    P p (3 cordes greus), S s (curt i apagat avall / amunt), X (cop apagat), M (palm mute),
 *    B A (polze: baix / baix alternat), 1 2 3 (dits i, m, a), T (3 agudes), C (pinça), _ (apaga).
 *  - Teclat: chord (acord tancat amb conducció de veus), low (arrel + quinta greus),
 *    R 3 5 7 (notes de l'acord), R+ 3+ 5+ 7+ (una octava amunt), R++ 3++ 5++ (dues), _ (apaga).
 *  - Baix: R 3 5 8 (arrel, tercera, quinta, octava), > (aproximació a l'acord següent), _.
 *  - Bateria: crash ride hho hhc tomH tomL snare rim kick shaker, i perc1…perc8 (extra).
 *
 * Els estils desats en v2 (patrons per rol) es migren a `normalizeStyle`.
 * Pur: el fan servir el reproductor, l'API (validació) i l'editor de l'admin.
 */

import { getT } from "../i18n"
import { SECTION_TYPES, type SectionType } from "../editor/sections"
import { DRUM_KIT_IDS, DRUM_LANES, PERC_LANES, drumSound } from "./drumCatalog"
import { normalizeEq, type EqBand } from "./eq"

export const TRACK_IDS = ["acoustic", "electric", "keys", "bass", "drums"] as const
export type TrackId = (typeof TRACK_IDS)[number]

export type PatternKind = "main" | "fill"

/** On s'assigna un patró: els tipus de secció, abans de la primera i després de l'última. */
export const SECTION_SLOTS = [...SECTION_TYPES, "_start", "_end"] as const
export type SectionSlot = (typeof SECTION_SLOTS)[number]
export type SectionMap = Record<SectionSlot, string>

const GUITAR_LANES = ["D", "d", "U", "u", "P", "p", "S", "s", "X", "M", "B", "A", "1", "2", "3", "T", "C", "_"] as const

export const LANES: Record<TrackId, readonly string[]> = {
  acoustic: GUITAR_LANES,
  electric: GUITAR_LANES,
  keys: ["chord", "low", "R", "3", "5", "7", "R+", "3+", "5+", "7+", "R++", "3++", "5++", "_"],
  bass: ["R", "3", "5", "8", ">", "_"],
  drums: [...DRUM_LANES, ...PERC_LANES],
}

/** Pistes on la durada (`len`) d'una nota té sentit. */
export const SUSTAIN_TRACKS: ReadonlySet<TrackId> = new Set(["acoustic", "electric", "keys", "bass"])
/** Pistes amb octava configurable. */
export const OCTAVE_TRACKS: ReadonlySet<TrackId> = new Set(["acoustic", "electric", "keys", "bass"])

/** Presets de l'amplificador de l'elèctrica (els valors es poden retocar a cada estil). */
export interface AmpSettings {
  /** Guany del preamplificador, 0–1. */
  gain: number
  /** Pila de to, −1…+1 cadascun. */
  bass: number
  mid: number
  treble: number
  /** Nivell de sortida, 0–1.5 (després de la compensació automàtica de volum). */
  level: number
}
export const AMP_PRESETS: Record<string, AmpSettings> = {
  clean: { gain: 0.08, bass: 0.1, mid: -0.1, treble: 0.25, level: 1 },
  crunch: { gain: 0.38, bass: 0.1, mid: 0.15, treble: 0.1, level: 1 },
  drive: { gain: 0.6, bass: 0.15, mid: 0.2, treble: 0.05, level: 1 },
  lead: { gain: 0.78, bass: 0.05, mid: 0.4, treble: 0.1, level: 1 },
  metal: { gain: 0.95, bass: 0.35, mid: -0.45, treble: 0.3, level: 1 },
}

export type LeslieMode = "stop" | "slow" | "fast"

/** Orgue tipus Hammond: tirants, percussió, clic, saturació i Leslie. */
export interface OrganSettings {
  /** Nou tirants (16', 5⅓', 8', 4', 2⅔', 2', 1⅗', 1⅓', 1'), 0–8. */
  drawbars: number[]
  /** Percussió: cap, 2a o 3a harmònica. */
  perc: 0 | 2 | 3
  percSoft: boolean
  percFast: boolean
  /** Clic de tecla, 0–1. */
  click: number
  /** Saturació del preamplificador, 0–1. */
  drive: number
  leslie: {
    mode: LeslieMode
    /** Velocitat de la botzina en lent i en ràpid (Hz); el rotor greu va una mica més lent. */
    slow: number
    fast: number
    /** Inèrcia de la botzina en canviar de velocitat (s); el rotor greu en triga el triple. */
    accel: number
    /** Profunditat del vibrato (Doppler) i del tremolo, 0–1. */
    depth: number
    tremolo: number
    /** −1: només el rotor greu, +1: només la botzina. */
    balance: number
  }
}

const LESLIE_BASE = { slow: 0.83, fast: 6.8, accel: 0.35, depth: 0.5, tremolo: 0.5, balance: 0 }

export const ORGAN_PRESETS: Record<string, OrganSettings> = {
  // 888000000: el so de jazz clàssic, amb percussió de 3a
  "organ-jazz": {
    drawbars: [8, 8, 8, 0, 0, 0, 0, 0, 0],
    perc: 3,
    percSoft: false,
    percFast: true,
    click: 0.5,
    drive: 0.1,
    leslie: { ...LESLIE_BASE, mode: "slow" },
  },
  // 888800000 + 1': gospel, Leslie ràpid
  "organ-gospel": {
    drawbars: [8, 8, 8, 8, 0, 0, 0, 0, 4],
    perc: 0,
    percSoft: false,
    percFast: true,
    click: 0.5,
    drive: 0.25,
    leslie: { ...LESLIE_BASE, mode: "fast" },
  },
  // Molts tirants i saturació: rock
  "organ-rock": {
    drawbars: [8, 8, 8, 6, 4, 4, 0, 0, 6],
    perc: 2,
    percSoft: false,
    percFast: true,
    click: 0.6,
    drive: 0.7,
    leslie: { ...LESLIE_BASE, mode: "fast", tremolo: 0.6 },
  },
}

/** Ajustos de l'orgue d'una pista de teclat (els seus o els del preset del timbre). */
export function organOf(def: Pick<TrackDef, "timbre" | "organ"> | undefined): OrganSettings {
  return def?.organ ?? ORGAN_PRESETS[def?.timbre ?? ""] ?? ORGAN_PRESETS["organ-jazz"]
}

export const isOrganTimbre = (timbre: string | undefined) => Boolean(timbre?.startsWith("organ"))

/** Notes apagades de les guitarres (palm mute, rasguejos curts, xoc). */
export interface MuteSettings {
  /** Nivell de la subtira, 0–2. */
  level: number
  /** Cop de la pua, 0–1. */
  attack: number
  /** Tall dels aguts (Hz). */
  tone: number
  /** Cua (ms). */
  decay: number
  /** Enviament a la sala, 0–3. */
  reverb: number
  eq?: EqBand[]
}

export const DEFAULT_MUTE: MuteSettings = { level: 1, attack: 0.45, tone: 1400, decay: 180, reverb: 1 }
export const MUTE_TRACKS: ReadonlySet<TrackId> = new Set(["acoustic", "electric"])
export const MUTE_LIMITS = { tone: [300, 5000], decay: [30, 800], reverb: [0, 3] } as const

export function muteOf(def: Pick<TrackDef, "mute"> | undefined): MuteSettings {
  return def?.mute ?? DEFAULT_MUTE
}

export const TIMBRES: Record<TrackId, readonly string[]> = {
  acoustic: ["steel", "nylon"],
  electric: Object.keys(AMP_PRESETS),
  keys: ["piano", "epiano", "organ-jazz", "organ-gospel", "organ-rock", "pad"],
  bass: ["finger", "synth"],
  drums: DRUM_KIT_IDS,
}

/** Força per defecte de cada carril (estils base i farciment). */
export const DEFAULT_VEL: Record<string, number> = {
  D: 0.82, d: 0.58, U: 0.62, u: 0.45, P: 0.85, p: 0.6, S: 0.7, s: 0.55, X: 0.7, M: 0.7,
  B: 0.78, A: 0.68, "1": 0.55, "2": 0.55, "3": 0.58, T: 0.6, C: 0.72,
  chord: 0.6, low: 0.65, R: 0.8, "5": 0.72, "7": 0.6, "8": 0.7, ">": 0.65,
  kick: 0.9, snare: 0.78, rim: 0.6, hhc: 0.45, hho: 0.5, ride: 0.5, crash: 0.8, tomH: 0.75, tomL: 0.78, shaker: 0.35,
  _: 0.5,
}

export function defaultVel(lane: string): number {
  return DEFAULT_VEL[lane] ?? DEFAULT_VEL[lane.replace(/\+/g, "")] ?? 0.6
}

export interface Step {
  /** Franja dins el patró (0 … bars·pulses·sub − 1). */
  step: number
  track: TrackId
  lane: string
  /** 0–1. */
  vel: number
  /** Durada en franges; sense, la nota sona fins a la següent (o la seva cua natural). */
  len?: number
}

export interface Pattern {
  /** Únic dins l'estil (minúscules, xifres i guionets). */
  id: string
  name: string
  kind: PatternKind
  bars: number
  events: Step[]
  /** Fills: patrons cap als quals pot anar (buit o absent = qualsevol). */
  to?: string[]
}

export interface DrumPieceDef {
  /** So del catàleg (drumCatalog.ts); sense, el del kit. */
  sound?: string
  /** Nivell de la fila, 0–2. */
  level?: number
  eq?: EqBand[]
}

export interface TrackDef {
  timbre: string
  /** Nivell de la pista dins l'estil, 0–2 (es multiplica per la mescla de l'usuari). */
  level: number
  /** Carril que es toca en un canvi d'acord que cau en una franja buida (sense: res). */
  fill?: string
  /** Octaves amunt (+) o avall (−), −2…+2. */
  octave?: number
  eq?: EqBand[]
  /** Elèctrica: ajustos de l'amplificador (sense: els del preset `timbre`). */
  amp?: AmpSettings
  /** Bateria: so, nivell i EQ de cada fila. */
  pieces?: Partial<Record<string, DrumPieceDef>>
  /** Teclat amb orgue: ajustos del Hammond (sense: els del preset `timbre`). */
  organ?: OrganSettings
  /** Guitarres: notes apagades (sense: `DEFAULT_MUTE`). */
  mute?: MuteSettings
  /** Preset d'instrument enllaçat (taula `instrument_presets`): actualitzar-lo canvia aquesta pista. */
  preset?: string
}

export type FillBefore = "never" | "pattern-change" | "every-section"

export interface StyleDef {
  v: 3
  id: string
  name: string
  /** `compound`: pensat per a 6/8 (pulsació partida en tres). `free`: sense pulsació. */
  feel: "simple" | "compound" | "free"
  /** Pulsacions per compàs amb què l'estil és natural. */
  meters: number[]
  /** Tempo habitual, en pulsacions per minut. */
  bpm: [number, number]
  /** Pulsacions per compàs del patró. */
  pulses: number
  /** Franges per pulsació. */
  sub: number
  /** 0–0.5: retard de les franges senars, en fracció de franja (només amb `sub` parell). */
  swing: number
  humanize: { ms: number; vel: number }
  tracks: Partial<Record<TrackId, TrackDef>>
  patterns: Pattern[]
  /** Patró de cada tipus de secció; `_start` abans de la primera, `_end` després de l'última
   *  (buit: continua el de l'última secció). */
  sectionMap: SectionMap
  transitions: { fillBefore: FillBefore; crashOnSection: boolean; outroRing: boolean }
}

export const DEFAULT_TRANSITIONS: StyleDef["transitions"] = {
  fillBefore: "pattern-change",
  crashOnSection: true,
  outroRing: true,
}

/** Rol de cada tipus de secció als estils v2 (i als base): quin patró li toca per defecte. */
export const DEFAULT_SECTION_ROLE: Record<SectionType, "verse" | "chorus" | "intro" | "outro"> = {
  Estrofa: "verse",
  Tornada: "chorus",
  "Pre-tornada": "verse",
  Pont: "verse",
  Solo: "chorus",
  Instrumental: "verse",
  Interludi: "verse",
  Intro: "intro",
  Outro: "outro",
}

export function stepsPerBar(style: Pick<StyleDef, "pulses" | "sub">): number {
  return style.pulses * style.sub
}

export function patternById(style: StyleDef, id: string | undefined): Pattern | null {
  return (id && style.patterns.find((p) => p.id === id)) || null
}

export function mainPatterns(style: StyleDef): Pattern[] {
  return style.patterns.filter((p) => p.kind === "main")
}

export function fillPatterns(style: StyleDef): Pattern[] {
  return style.patterns.filter((p) => p.kind === "fill")
}

/** Patró d'un lloc del mapa de seccions (si apunta a un que no existeix: el primer main). */
export function patternForSlot(style: StyleDef, slot: SectionSlot): Pattern | null {
  return patternById(style, style.sectionMap[slot]) ?? (slot === "_end" ? null : (mainPatterns(style)[0] ?? null))
}

/** Fills que poden anar cap al patró `target`: els que el nomenen i, si no n'hi ha cap, els oberts. */
export function fillsFor(style: StyleDef, target: string): Pattern[] {
  const fills = fillPatterns(style).filter((p) => p.events.length > 0)
  const named = fills.filter((p) => p.to?.includes(target))
  return named.length ? named : fills.filter((p) => !p.to || p.to.length === 0)
}

/** Pistes que sonen, en l'ordre canònic. */
export function activeTracks(style: StyleDef): TrackId[] {
  return TRACK_IDS.filter((t) => style.tracks[t] && style.tracks[t]!.level > 0)
}

/** Files de la bateria que mostra l'editor: les fixes i les extra que l'estil fa servir. */
export function drumLanes(style: StyleDef): string[] {
  const pieces = style.tracks.drums?.pieces ?? {}
  const used = new Set(style.patterns.flatMap((p) => p.events.filter((e) => e.track === "drums").map((e) => e.lane)))
  return [...DRUM_LANES, ...PERC_LANES.filter((l) => pieces[l] || used.has(l))]
}

/** ID nou per a un patró (`base`, `base-2`…). */
export function newPatternId(style: StyleDef, base: string): string {
  const slug =
    base
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "patro"
  const taken = new Set(style.patterns.map((p) => p.id))
  if (!taken.has(slug)) return slug
  for (let k = 2; ; k++) if (!taken.has(`${slug}-${k}`)) return `${slug}-${k}`
}

function patternName(role: string): string {
  const names = getT().admin.styles.editor.rols as Record<string, string>
  return names[role] ?? role
}

/** Mapa de seccions per defecte segons els patrons que hi ha (estrofa, tornada, intro, outro). */
export function defaultSectionMap(patterns: readonly Pattern[]): SectionMap {
  const has = (id: string) => patterns.some((p) => p.id === id && p.kind === "main" && p.events.length > 0)
  const first = patterns.find((p) => p.kind === "main")?.id ?? "verse"
  const verse = has("verse") ? "verse" : first
  const map = {} as SectionMap
  for (const t of SECTION_TYPES) {
    const role = DEFAULT_SECTION_ROLE[t]
    map[t] = has(role) ? role : verse
  }
  map._start = has("intro") ? "intro" : verse
  map._end = has("outro") ? "outro" : ""
  return map
}

/** Estil buit, per crear-ne un de nou a l'editor. */
export function emptyStyle(id: string, name: string): StyleDef {
  const patterns: Pattern[] = [{ id: "verse", name: patternName("verse"), kind: "main", bars: 1, events: [] }]
  return {
    v: 3,
    id,
    name,
    feel: "simple",
    meters: [4],
    bpm: [70, 140],
    pulses: 4,
    sub: 2,
    swing: 0,
    humanize: { ms: 4, vel: 0.06 },
    tracks: { acoustic: { timbre: "steel", level: 0.9, fill: "D" }, bass: { timbre: "finger", level: 0.8, fill: "R" } },
    patterns,
    sectionMap: { ...defaultSectionMap(patterns), Tornada: "verse", Intro: "verse" },
    transitions: { ...DEFAULT_TRANSITIONS },
  }
}

// ── Migració i neteja ────────────────────────────────────────────────────────

interface StyleDefV2 extends Omit<StyleDef, "v" | "patterns" | "sectionMap" | "transitions"> {
  v: 2
  patterns: Partial<Record<string, { bars: number; events: Step[] }>>
  sectionMap?: Partial<Record<string, string>>
  transitions: { fillBefore: string; crashOnSection: boolean; outroRing: boolean }
}

const V2_ROLES = ["verse", "chorus", "intro", "outro", "fill"] as const
const TIMBRE_RENAME: Record<string, string> = { organ: "organ-jazz" }
const LANE_RENAME: Record<string, string> = { "8": "R+" }

/** Estil v2 (patrons per rol) → v3. */
function migrateV2(s: StyleDefV2): StyleDef {
  const patterns: Pattern[] = []
  for (const role of V2_ROLES) {
    const p = s.patterns[role]
    if (!p || (role !== "verse" && p.events.length === 0)) continue
    patterns.push({
      id: role,
      name: patternName(role),
      kind: role === "fill" ? "fill" : "main",
      bars: p.bars,
      events: p.events.map((e) => (e.track === "keys" && LANE_RENAME[e.lane] ? { ...e, lane: LANE_RENAME[e.lane] } : e)),
    })
  }
  if (!patterns.some((p) => p.kind === "main")) {
    patterns.unshift({ id: "verse", name: patternName("verse"), kind: "main", bars: 1, events: [] })
  }
  const has = (id: string) => patterns.some((p) => p.id === id)
  const defaults = defaultSectionMap(patterns)
  const sectionMap = { ...defaults }
  for (const t of SECTION_TYPES) {
    const role = s.sectionMap?.[t]
    if (role) sectionMap[t] = has(role) ? role : defaults.Estrofa
  }
  const tracks: StyleDef["tracks"] = {}
  for (const t of TRACK_IDS) {
    const def = s.tracks[t]
    if (!def) continue
    tracks[t] = { ...def, timbre: TIMBRE_RENAME[def.timbre] ?? def.timbre }
  }
  return {
    ...s,
    v: 3,
    tracks,
    patterns,
    sectionMap,
    transitions: {
      fillBefore: s.transitions.fillBefore === "role-change" ? "pattern-change" : (s.transitions.fillBefore as FillBefore),
      crashOnSection: s.transitions.crashOnSection,
      outroRing: s.transitions.outroRing,
    },
  }
}

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi)
const num = (x: unknown, fallback: number) => (typeof x === "number" && Number.isFinite(x) ? x : fallback)

/** Neteja una pista (valors dins els límits, timbre conegut; també als presets d'instrument). */
export function normalizeTrack(t: TrackId, def: TrackDef): TrackDef {
  const out: TrackDef = { timbre: TIMBRES[t].includes(def.timbre) ? def.timbre : TIMBRES[t][0], level: clamp(num(def.level, 1), 0, 2) }
  if (def.fill && t !== "drums" && LANES[t].includes(def.fill)) out.fill = def.fill
  if (def.octave && OCTAVE_TRACKS.has(t)) out.octave = clamp(Math.round(def.octave), -2, 2)
  const eq = normalizeEq(def.eq)
  if (eq) out.eq = eq
  Object.assign(out, normalizeTrackExtras(t, def))
  if (def.preset && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(def.preset)) out.preset = def.preset
  return out
}

/** Neteja l'amplificador, les files de la bateria, l'orgue i el mute d'una pista (també als presets d'instrument). */
export function normalizeTrackExtras(t: TrackId, def: TrackDef): Pick<TrackDef, "amp" | "pieces" | "organ" | "mute"> {
  const out: Pick<TrackDef, "amp" | "pieces" | "organ" | "mute"> = {}
  if (t === "electric" && def.amp) {
    out.amp = {
      gain: clamp(def.amp.gain, 0, 1),
      bass: clamp(def.amp.bass, -1, 1),
      mid: clamp(def.amp.mid, -1, 1),
      treble: clamp(def.amp.treble, -1, 1),
      level: clamp(def.amp.level, 0, 1.5),
    }
  }
  if (t === "drums" && def.pieces) {
    const pieces: TrackDef["pieces"] = {}
    for (const [lane, pd] of Object.entries(def.pieces)) {
      if (!pd || !LANES.drums.includes(lane)) continue
      const d: DrumPieceDef = {}
      if (pd.sound && drumSound(pd.sound)) d.sound = pd.sound
      if (pd.level !== undefined && pd.level !== 1) d.level = clamp(pd.level, 0, 2)
      const peq = normalizeEq(pd.eq)
      if (peq) d.eq = peq
      if (Object.keys(d).length || lane.startsWith("perc")) pieces[lane] = d
    }
    if (Object.keys(pieces).length) out.pieces = pieces
  }
  if (t === "keys" && def.organ && isOrganTimbre(def.timbre)) {
    const o = def.organ
    const base = organOf({ timbre: def.timbre })
    const l = o.leslie ?? base.leslie
    out.organ = {
      drawbars: Array.from({ length: 9 }, (_, i) => clamp(Math.round(num(o.drawbars?.[i], 0)), 0, 8)),
      perc: o.perc === 2 || o.perc === 3 ? o.perc : 0,
      percSoft: Boolean(o.percSoft),
      percFast: o.percFast !== false,
      click: clamp(num(o.click, base.click), 0, 1),
      drive: clamp(num(o.drive, base.drive), 0, 1),
      leslie: {
        mode: (["stop", "slow", "fast"] as const).includes(l.mode) ? l.mode : base.leslie.mode,
        slow: clamp(num(l.slow, base.leslie.slow), 0.1, 3),
        fast: clamp(num(l.fast, base.leslie.fast), 3, 10),
        accel: clamp(num(l.accel, base.leslie.accel), 0.05, 3),
        depth: clamp(num(l.depth, base.leslie.depth), 0, 1),
        tremolo: clamp(num(l.tremolo, base.leslie.tremolo), 0, 1),
        balance: clamp(num(l.balance, 0), -1, 1),
      },
    }
  }
  if (MUTE_TRACKS.has(t) && def.mute) {
    const m = def.mute
    const mute: MuteSettings = {
      level: clamp(num(m.level, 1), 0, 2),
      attack: clamp(num(m.attack, DEFAULT_MUTE.attack), 0, 1),
      tone: clamp(num(m.tone, DEFAULT_MUTE.tone), ...MUTE_LIMITS.tone),
      decay: clamp(num(m.decay, DEFAULT_MUTE.decay), ...MUTE_LIMITS.decay),
      reverb: clamp(num(m.reverb, DEFAULT_MUTE.reverb), ...MUTE_LIMITS.reverb),
    }
    const meq = normalizeEq(m.eq)
    if (meq) mute.eq = meq
    out.mute = mute
  }
  return out
}

/**
 * Neteja un estil (i el migra si és v2): esdeveniments fora del patró, de carrils desconeguts o
 * repetits fora; IDs de patró únics; mapa de seccions que apunta a patrons main que existeixen;
 * valors dins els límits; ordre estable.
 */
export function normalizeStyle(input: StyleDef | StyleDefV2): StyleDef {
  const style = input.v === 2 ? migrateV2(input) : input
  const n = stepsPerBar(style)
  const seenIds = new Set<string>()
  const patterns: Pattern[] = []
  for (const p of style.patterns) {
    let id = p.id || "patro"
    for (let k = 2; seenIds.has(id); k++) id = `${p.id}-${k}`
    seenIds.add(id)
    const bars = clamp(Math.round(p.bars), 1, 4)
    const seen = new Set<string>()
    const events = p.events
      .filter((e) => e.step >= 0 && e.step < bars * n && LANES[e.track]?.includes(e.lane) && style.tracks[e.track])
      .filter((e) => {
        const k = `${e.step}|${e.track}|${e.lane}`
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      .map((e) => {
        const out: Step = { step: e.step, track: e.track, lane: e.lane, vel: Math.round(clamp(e.vel, 0.05, 1) * 100) / 100 }
        if (e.len && SUSTAIN_TRACKS.has(e.track)) out.len = clamp(Math.round(e.len), 1, bars * n - e.step)
        return out
      })
      .sort((a, b) => a.step - b.step || a.track.localeCompare(b.track) || a.lane.localeCompare(b.lane))
    const out: Pattern = { id, name: (p.name || id).slice(0, 40), kind: p.kind === "fill" ? "fill" : "main", bars, events }
    if (out.kind === "fill" && p.to?.length) out.to = [...new Set(p.to)]
    patterns.push(out)
  }
  if (!patterns.some((p) => p.kind === "main")) {
    patterns.unshift({ id: seenIds.has("verse") ? "estrofa" : "verse", name: patternName("verse"), kind: "main", bars: 1, events: [] })
  }
  const mains = new Set(patterns.filter((p) => p.kind === "main").map((p) => p.id))
  const firstMain = patterns.find((p) => p.kind === "main")!.id
  for (const p of patterns) if (p.to) p.to = p.to.filter((x) => mains.has(x))
  const sectionMap = {} as SectionMap
  for (const slot of SECTION_SLOTS) {
    const v = style.sectionMap?.[slot]
    sectionMap[slot] = v && mains.has(v) ? v : slot === "_end" ? "" : firstMain
  }

  const tracks: StyleDef["tracks"] = {}
  for (const t of TRACK_IDS) {
    const def = style.tracks[t]
    if (def) tracks[t] = normalizeTrack(t, def)
  }
  return {
    v: 3,
    id: style.id,
    name: style.name,
    feel: style.feel,
    meters: style.meters,
    bpm: style.bpm,
    pulses: style.pulses,
    sub: style.sub,
    swing: clamp(style.swing, 0, 0.5),
    humanize: { ms: clamp(style.humanize.ms, 0, 30), vel: clamp(style.humanize.vel, 0, 0.3) },
    tracks,
    patterns,
    sectionMap,
    transitions: {
      fillBefore: (["never", "pattern-change", "every-section"] as const).includes(style.transitions.fillBefore)
        ? style.transitions.fillBefore
        : "pattern-change",
      crashOnSection: Boolean(style.transitions.crashOnSection),
      outroRing: Boolean(style.transitions.outroRing),
    },
  }
}

export type { StyleDefV2 }
