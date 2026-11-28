/**
 * src/lib/player/builtinStyles.ts — Els 15 estils base de l'acompanyament.
 *
 * Els IDs són contracte amb el transcriptor (`rhythm.style`) i amb `songs.rhythm` (styles.ts).
 * L'admin els pot modificar des de l'editor (la versió modificada es desa a la BD i mana); aquí hi
 * ha l'original, que és el que torna «Restaura l'original».
 *
 * Els patrons s'escriuen amb fitxes per franja, separades per espais (`|` separa compassos, per
 * llegibilitat):
 *  - guitarres, teclat i baix: el carril (`D`, `chord`, `R`…), amb `!` per accentuar-lo i `~N` per
 *    a la durada en franges (`chord~4`); `.` = res.
 *  - bateria: una fila per peça amb `x` (normal), `X` (accent), `o` (fluix) o `.` (res).
 */

import { getT } from "../i18n"
import {
  DEFAULT_TRANSITIONS,
  defaultSectionMap,
  defaultVel,
  normalizeStyle,
  stepsPerBar,
  type Pattern,
  type Step,
  type StyleDef,
  type TrackDef,
  type TrackId,
} from "./styleModel"
import { STYLE_IDS, type StyleId } from "./styles"

type MelodicTrack = Exclude<TrackId, "drums">
interface PatternSrc {
  acoustic?: string
  electric?: string
  keys?: string
  bass?: string
  drums?: Record<string, string>
}

function cells(row: string): string[] {
  return row.replace(/\|/g, " ").trim().split(/\s+/).filter(Boolean)
}

type Role = "verse" | "chorus" | "intro" | "outro" | "fill"

/** Fitxes → esdeveniments i compassos. El nombre de compassos surt de la llargada de les files. */
export function pattern(n: number, src: PatternSrc): Pick<Pattern, "bars" | "events"> {
  const events: Step[] = []
  let maxLen = 0
  for (const track of ["acoustic", "electric", "keys", "bass"] as MelodicTrack[]) {
    const row = src[track]
    if (!row) continue
    const toks = cells(row)
    maxLen = Math.max(maxLen, toks.length)
    toks.forEach((tok, step) => {
      if (tok === ".") return
      const m = /^([^!~]+)(!?)(?:~(\d+))?$/.exec(tok)
      if (!m) throw new Error(`Fitxa no vàlida: ${tok}`)
      const [, lane, accent, len] = m
      const vel = Math.min(defaultVel(lane) * (accent ? 1.15 : 1), 1)
      events.push({ step, track, lane, vel: round(vel), ...(len ? { len: Number(len) } : {}) })
    })
  }
  for (const [lane, row] of Object.entries(src.drums ?? {})) {
    const toks = cells(row)
    maxLen = Math.max(maxLen, toks.length)
    toks.forEach((tok, step) => {
      const base = defaultVel(lane)
      const vel = tok === "x" ? base : tok === "X" ? Math.min(base * 1.25, 1) : tok === "o" ? base * 0.5 : 0
      if (vel > 0) events.push({ step, track: "drums", lane, vel: round(vel) })
    })
  }
  return { bars: Math.max(1, Math.ceil(maxLen / n)), events }
}

function round(x: number): number {
  return Math.round(x * 100) / 100
}

interface StyleSrc {
  feel?: StyleDef["feel"]
  pulses: number
  sub: number
  bpm: [number, number]
  meters: number[]
  swing?: number
  tracks: Partial<Record<TrackId, TrackDef>>
  patterns: Partial<Record<Role, PatternSrc>>
  transitions?: Partial<StyleDef["transitions"]>
}

const ROLE_ORDER: Role[] = ["verse", "chorus", "intro", "outro", "fill"]

function style(id: StyleId, s: StyleSrc): StyleDef {
  const n = stepsPerBar(s)
  const names = getT().admin.styles.editor.rols
  const patterns: Pattern[] = ROLE_ORDER.filter((r) => s.patterns[r]).map((role) => ({
    id: role,
    name: names[role],
    kind: role === "fill" ? "fill" : "main",
    ...pattern(n, s.patterns[role]!),
  }))
  return normalizeStyle({
    v: 3,
    id,
    name: getT().public.player.estils[id],
    feel: s.feel ?? "simple",
    meters: s.meters,
    bpm: s.bpm,
    pulses: s.pulses,
    sub: s.sub,
    swing: s.swing ?? 0,
    humanize: { ms: 4, vel: 0.06 },
    tracks: s.tracks,
    patterns,
    sectionMap: defaultSectionMap(patterns),
    transitions: { ...DEFAULT_TRANSITIONS, ...s.transitions },
  })
}

const acoustic = (level: number, fill: string, timbre = "steel"): TrackDef => ({ timbre, level, fill })
const keys = (timbre: string, level: number): TrackDef => ({ timbre, level, fill: "chord" })
const bass = (level: number): TrackDef => ({ timbre: "finger", level, fill: "R" })
const drums = (level: number, timbre = "rusty"): TrackDef => ({ timbre, level })

const QUIET = { fillBefore: "never", crashOnSection: false } as const

const DEFS: Record<StyleId, StyleDef> = {
  pop: style("pop", {
    pulses: 4, sub: 2, bpm: [80, 140], meters: [4],
    tracks: { acoustic: acoustic(0.85, "D"), keys: keys("piano", 0.45), bass: bass(0.8), drums: drums(0.7) },
    patterns: {
      verse: {
        acoustic: "D! . D U . U D U",
        bass: "R . . R 5 . . .",
        drums: { kick: "x . . . x x . .", snare: ". . x . . . x .", hhc: "x o x o x o x o" },
      },
      chorus: {
        acoustic: "D! . D U . U D! U",
        keys: "chord~3 . . chord~3 . . chord~2 .",
        bass: "R . . R R . 5 .",
        drums: { kick: "x . . x x . . .", snare: ". . X . . . X .", hhc: "x o x o x o x .", hho: ". . . . . . . x" },
      },
      fill: {
        drums: { kick: "x . . . . . . .", snare: ". . x . x x . .", tomH: ". . . . . . x .", tomL: ". . . . . . . x" },
      },
    },
  }),

  balada: style("balada", {
    pulses: 4, sub: 2, bpm: [50, 95], meters: [4],
    tracks: { acoustic: acoustic(0.85, "B"), keys: keys("epiano", 0.4), bass: bass(0.7), drums: drums(0.5) },
    patterns: {
      verse: {
        acoustic: "B! 1 2 3 A 3 2 1",
        bass: "R~8 . . . . . . .",
      },
      chorus: {
        acoustic: "B! 1 2 3 A 3 2 1",
        keys: "chord~8 . . . . . . .",
        bass: "R~3 . . R~1 5~4 . . .",
        drums: { kick: "x . . . . x . .", rim: ". . x . . . x .", hhc: "x o x o x o x o" },
      },
      fill: {
        drums: { kick: "x . . . . . . .", tomH: ". . . . x . o .", tomL: ". . . . . . x x" },
      },
    },
  }),

  rock: style("rock", {
    pulses: 4, sub: 2, bpm: [100, 190], meters: [4],
    tracks: {
      electric: { timbre: "drive", level: 0.8, fill: "P" },
      keys: keys("organ-rock", 0.3),
      bass: bass(0.85),
      drums: drums(0.8),
    },
    patterns: {
      verse: {
        electric: "M! M M M M! M M M",
        bass: "R R R R R R R R",
        drums: { kick: "x . . . x x . .", snare: ". . x . . . x .", hhc: "x x x x x x x x" },
      },
      chorus: {
        electric: "P! . P p P! . P p",
        keys: "chord~8 . . . . . . .",
        bass: "R R R R R R R R",
        drums: { kick: "x . . x x . . .", snare: ". . X . . . X .", ride: "X x X x X x X x" },
      },
      fill: {
        drums: { kick: "x . . . x . . .", snare: ". . . . x x X X", tomH: ". . x . . . . .", tomL: ". . . x . . . ." },
      },
    },
  }),

  folk: style("folk", {
    pulses: 4, sub: 2, bpm: [80, 150], meters: [4, 2],
    tracks: { acoustic: acoustic(0.9, "D"), bass: bass(0.7), drums: drums(0.55, "cajon") },
    patterns: {
      verse: {
        acoustic: "B! . d u A . d u",
        bass: "R . . . 5 . . .",
        drums: { kick: "x . . . x . . .", snare: ". . x . . . x ." },
      },
      chorus: {
        acoustic: "D! . D u . u D u",
        bass: "R . . R 5 . . .",
        drums: { kick: "x . . x x . . .", snare: ". . X . . . X .", shaker: "x o x o x o x o" },
      },
      fill: {
        drums: { kick: "x . . . . . . .", snare: ". . . . x . x x" },
      },
    },
    transitions: { crashOnSection: false },
  }),

  rumba: style("rumba", {
    pulses: 4, sub: 4, bpm: [90, 150], meters: [4],
    tracks: { acoustic: acoustic(0.9, "D", "nylon"), bass: bass(0.7), drums: drums(0.6, "cajon") },
    patterns: {
      verse: {
        acoustic: "D! . d U X . d U D . d U X! . d U",
        bass: "R . . . . . 5 . R . . . . . 5 .",
        drums: {
          kick: "x . . . . . . x x . . . . . . .",
          snare: ". . . . x . . . . . . . x . . .",
          shaker: ". . x . . . x . . . x . . . x .",
        },
      },
      chorus: {
        acoustic: "D! . d U X! . d U D! . d U X! . d U",
        bass: "R . . . . . 5 . R . . . . . 5 .",
        drums: {
          kick: "x . . . . . . x x . . . . . . x",
          snare: ". . . . X . . o . . . . X . . o",
          shaker: "o . x . o . x . o . x . o . x .",
        },
      },
      fill: {
        drums: { kick: "x . . . . . . . . . . . . . . .", snare: ". . . . x . . . x . x . X o X X" },
      },
    },
    transitions: { crashOnSection: false },
  }),

  havanera: style("havanera", {
    pulses: 2, sub: 4, bpm: [55, 100], meters: [2, 4],
    tracks: { acoustic: acoustic(0.85, "B", "nylon"), keys: keys("piano", 0.35), bass: bass(0.7), drums: drums(0.4, "cajon") },
    patterns: {
      verse: {
        acoustic: "B! . . T T . T .",
        bass: "R . . 5 R . . .",
        drums: { shaker: "x . . x x . x ." },
      },
      chorus: {
        acoustic: "B! . . T T . T .",
        keys: "chord~3 . . chord~1 chord~2 . chord~2 .",
        bass: "R . . 5 R . . .",
        drums: { shaker: "X . . x X . x .", kick: "x . . . . . . ." },
      },
    },
    transitions: QUIET,
  }),

  marxa: style("marxa", {
    pulses: 4, sub: 2, bpm: [95, 150], meters: [2, 4],
    tracks: { acoustic: acoustic(0.85, "S"), bass: bass(0.75), drums: drums(0.6) },
    patterns: {
      verse: {
        acoustic: "B! . S . A . S .",
        bass: "R . . . 5 . . .",
        drums: { kick: "x . . . x . . .", snare: ". . x . . . x ." },
      },
      chorus: {
        acoustic: "B! . S . A! . S S",
        bass: "R . . . 5 . 5 .",
        drums: { kick: "x . x . x . x .", snare: "o o X o o o X o" },
      },
      fill: {
        drums: { kick: "x . . . . . . .", snare: "x o x o x x X X" },
      },
    },
  }),

  reggae: style("reggae", {
    pulses: 4, sub: 2, bpm: [60, 180], meters: [4],
    tracks: {
      electric: { timbre: "clean", level: 0.7, fill: "S" },
      keys: keys("organ-jazz", 0.35),
      bass: bass(0.9),
      drums: drums(0.6),
    },
    patterns: {
      verse: {
        electric: ". S . S . S! . S",
        bass: "R . . 5 . . R .",
        drums: { kick: ". . . . x . . .", rim: ". . . . x . . .", hhc: "x o x o x o x o" },
      },
      chorus: {
        electric: ". S . S . S! . S",
        keys: ". chord~1 . chord~1 . chord~1 . chord~1",
        bass: "R . . 5 . . R .",
        drums: { kick: "x . . . x . . .", snare: ". . . . X . . .", hhc: "x o x o x o x o" },
      },
      fill: {
        drums: { kick: ". . . . x . . .", snare: ". . . . x . . .", tomH: ". . . . . . x .", tomL: ". . . . . . . x" },
      },
    },
  }),

  bossa: style("bossa", {
    pulses: 4, sub: 2, bpm: [100, 160], meters: [4],
    tracks: { acoustic: acoustic(0.85, "C", "nylon"), keys: keys("epiano", 0.3), bass: bass(0.7), drums: drums(0.45, "rusty-brush") },
    patterns: {
      verse: {
        acoustic: "C! . . T A T . . | C! . . T A T . .",
        bass: "R~3 . . 5~1 5~4 . . . | R~3 . . 5~1 5~4 . . .",
        drums: {
          rim: "x . . x . . x . | . . x . . x . .",
          kick: "x . . x x . . x | x . . x x . . x",
          hhc: "o o o o o o o o | o o o o o o o o",
        },
      },
      chorus: {
        acoustic: "C! . . T A T . . | C! . . T A T . .",
        keys: ". . chord~2 . . . chord~2 . | . chord~2 . . . chord~2 . .",
        bass: "R~3 . . 5~1 5~4 . . . | R~3 . . 5~1 5~4 . . .",
        drums: {
          rim: "x . . x . . x . | . . x . . x . .",
          kick: "x . . x x . . x | x . . x x . . x",
          shaker: "x o x o x o x o | x o x o x o x o",
        },
      },
    },
    transitions: QUIET,
  }),

  swing: style("swing", {
    pulses: 4, sub: 3, bpm: [90, 200], meters: [4],
    tracks: { acoustic: acoustic(0.75, "D"), keys: keys("piano", 0.45), bass: bass(0.85), drums: drums(0.55, "rusty-brush") },
    patterns: {
      verse: {
        acoustic: "D! . u D . u D . u D . u",
        bass: "R . . 3 . . 5 . . > . .",
        drums: {
          ride: "x . . x . x x . . x . x",
          hhc: ". . . x . . . . . x . .",
          kick: "o . . . . . o . . . . .",
        },
      },
      chorus: {
        acoustic: "D! . u D . u D! . u D . u",
        keys: "chord~2 . . . . chord~2 . . . . . .",
        bass: "R . . 3 . . 5 . . > . .",
        drums: {
          ride: "X . . x . x X . . x . x",
          hhc: ". . . x . . . . . x . .",
          snare: ". . o . . . . . o . . .",
          kick: "o . . . . . o . . . . .",
        },
      },
      fill: {
        drums: { snare: ". . . . . . x . x x . X", kick: "x . . . . . . . . . . ." },
      },
    },
  }),

  vals: style("vals", {
    pulses: 3, sub: 2, bpm: [90, 210], meters: [3],
    tracks: { acoustic: acoustic(0.85, "B"), keys: keys("piano", 0.35), bass: bass(0.7), drums: drums(0.35) },
    patterns: {
      verse: {
        acoustic: "B! . d . d .",
        bass: "R . . . . .",
        drums: { hhc: ". . x . x ." },
      },
      chorus: {
        acoustic: "B! . d . d .",
        keys: ". . chord~2 . chord~2 .",
        bass: "R . . . 5 .",
        drums: { kick: "x . . . . .", hhc: ". . x . x ." },
      },
    },
    transitions: QUIET,
  }),

  "vals-arpegi": style("vals-arpegi", {
    pulses: 3, sub: 2, bpm: [60, 140], meters: [3],
    tracks: { acoustic: acoustic(0.85, "B"), keys: keys("piano", 0.3), bass: bass(0.6) },
    patterns: {
      verse: { acoustic: "B! 1 2 3 2 1", bass: "R~6 . . . . ." },
      chorus: { acoustic: "B! 1 2 3 2 1", keys: "chord~6 . . . . .", bass: "R~6 . . . . ." },
    },
    transitions: QUIET,
  }),

  "compost-arpegi": style("compost-arpegi", {
    feel: "compound", pulses: 2, sub: 3, bpm: [35, 75], meters: [2],
    tracks: { acoustic: acoustic(0.85, "B"), keys: keys("epiano", 0.3), bass: bass(0.6) },
    patterns: {
      verse: { acoustic: "B! 1 2 3 2 1", bass: "R~6 . . . . ." },
      chorus: { acoustic: "B! 1 2 3 2 1", keys: "chord~6 . . . . .", bass: "R~6 . . . . ." },
    },
    transitions: QUIET,
  }),

  "compost-rasgueig": style("compost-rasgueig", {
    feel: "compound", pulses: 2, sub: 3, bpm: [50, 110], meters: [2, 4],
    tracks: { acoustic: acoustic(0.85, "D"), keys: keys("piano", 0.35), bass: bass(0.75), drums: drums(0.5) },
    patterns: {
      verse: {
        acoustic: "D! . u D u d",
        bass: "R . . 5 . .",
        drums: { kick: "x . . . . .", snare: ". . . x . .", hhc: "x o o x o o" },
      },
      chorus: {
        acoustic: "D! . u D! u d",
        keys: "chord~3 . . chord~3 . .",
        bass: "R . . 5 . .",
        drums: { kick: "x . . x . .", snare: ". . . X . .", hhc: "x o o x o o" },
      },
      fill: {
        drums: { kick: "x . . . . .", snare: ". . . x x X" },
      },
    },
  }),

  lliure: style("lliure", {
    feel: "free", pulses: 1, sub: 1, bpm: [0, 400], meters: [1, 2, 3, 4],
    tracks: { acoustic: acoustic(0.85, "D"), keys: keys("pad", 0.3), bass: bass(0.7) },
    patterns: { verse: { acoustic: "D" } },
    transitions: { fillBefore: "never", crashOnSection: false, outroRing: false },
  }),
}

/** Còpia nova de l'estil base (es pot modificar sense tocar l'original). */
export function builtinStyle(id: StyleId): StyleDef {
  return structuredClone(DEFS[id])
}

export function builtinStyles(): StyleDef[] {
  return STYLE_IDS.map(builtinStyle)
}
