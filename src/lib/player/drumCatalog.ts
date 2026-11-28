/**
 * src/lib/player/drumCatalog.ts — Catàleg de sons de bateria i percussió (pur).
 *
 * Cada fila de la bateria d'un estil (bombo, caixa… i les files de percussió extra) toca un so
 * d'aquest catàleg: una mostra gravada (`set` = carpeta de public/audio, `piece` = peça del
 * manifest) o un so sintetitzat (`synth`, synth.ts). Els kits són presets: omplen totes les files
 * d'un cop i fan de valor per defecte de les files que l'estil no ha triat.
 *
 * Només es baixen les mostres que fan servir les notes arranjades (sampler.ts).
 */

/** Files fixes de la bateria (de dalt a baix a la graella). */
export const DRUM_LANES = ["crash", "ride", "hho", "hhc", "tomH", "tomL", "snare", "rim", "kick", "shaker"] as const
export type DrumLane = (typeof DRUM_LANES)[number]
/** Files de percussió que l'editor pot afegir (cadascuna amb el so que es triï). */
export const PERC_LANES = ["perc1", "perc2", "perc3", "perc4", "perc5", "perc6", "perc7", "perc8"] as const
export type PercLane = (typeof PERC_LANES)[number]
export type AnyDrumLane = DrumLane | PercLane

export type DrumCategory = "kick" | "snare" | "rim" | "clap" | "hihat" | "cymbal" | "tom" | "hand" | "shaker"

/** Sons de bateria sintetitzats (synth.ts). */
export const SYNTH_DRUMS = [
  "kick", "snare", "rim", "hhc", "hho", "ride", "crash", "tomH", "tomL", "shaker",
  "cajonBass", "cajonSlap",
  "808kick", "808snare", "808clap", "808hhc", "808hho", "808cow", "808tomH", "808tomL", "808rim",
  "909kick", "909snare", "909clap", "909hhc", "909hho", "909ride", "909crash", "909tomH", "909tomL", "909rim",
] as const
export type SynthDrum = (typeof SYNTH_DRUMS)[number]

export interface DrumSound {
  id: string
  category: DrumCategory
  /** Kit d'on surt (per al nom i per agrupar-los al desplegable). */
  kit: string
  /** Variant dins el kit (nom propi o número), si n'hi ha més d'una de la mateixa categoria. */
  variant?: string
  /** Mostra: carpeta sota /audio (amb manifest.json) i peça del manifest. */
  set?: string
  piece?: string
  /** So sintetitzat (el de la mostra, si no carrega; o l'únic, si no n'hi ha). */
  synth: SynthDrum
}

const vir = (piece: DrumLane, category: DrumCategory, synth: SynthDrum): DrumSound => ({
  id: `vir-${piece}`,
  category,
  kit: "kit",
  set: "v1/kit",
  piece,
  synth,
})
/** So gravat d'una carpeta pròpia (`v1/drums/<id>`, peça «hit»; scripts/prepare-samples.mjs). */
const rec = (id: string, category: DrumCategory, kit: string, synth: SynthDrum): DrumSound => ({
  id,
  category,
  kit,
  set: `v1/drums/${id}`,
  piece: "hit",
  synth,
})
const syn = (id: string, category: DrumCategory, kit: string, synth: SynthDrum, variant?: string): DrumSound => ({
  id,
  category,
  kit,
  synth,
  ...(variant ? { variant } : {}),
})

export const DRUM_SOUNDS: DrumSound[] = [
  // Big Rusty Drums (Karoryfer, gravada, CC0), amb baquetes i amb escombretes
  rec("rusty-kick", "kick", "rusty", "kick"),
  rec("rusty-snare", "snare", "rusty", "snare"),
  rec("rusty-snare-brush", "snare", "rusty-brush", "snare"),
  rec("rusty-rim", "rim", "rusty", "rim"),
  rec("rusty-hhc", "hihat", "rusty", "hhc"),
  rec("rusty-hhc-brush", "hihat", "rusty-brush", "hhc"),
  rec("rusty-hho", "hihat", "rusty", "hho"),
  rec("rusty-ride", "cymbal", "rusty", "ride"),
  rec("rusty-ride-brush", "cymbal", "rusty-brush", "ride"),
  rec("rusty-crash", "cymbal", "rusty", "crash"),
  rec("rusty-tomH", "tom", "rusty", "tomH"),
  rec("rusty-tomL", "tom", "rusty", "tomL"),
  // Swirly Drums (Karoryfer, gravada, CC0)
  rec("swirly-kick", "kick", "swirly", "kick"),
  rec("swirly-snare", "snare", "swirly", "snare"),
  rec("swirly-rim", "rim", "swirly", "rim"),
  rec("swirly-hhc", "hihat", "swirly", "hhc"),
  rec("swirly-hho", "hihat", "swirly", "hho"),
  rec("swirly-ride", "cymbal", "swirly", "ride"),
  rec("swirly-crash", "cymbal", "swirly", "crash"),
  rec("swirly-tomH", "tom", "swirly", "tomH"),
  rec("swirly-tomL", "tom", "swirly", "tomL"),
  rec("swirly-cowbell", "hand", "swirly", "808cow"),
  rec("swirly-bongoH", "hand", "swirly", "tomH"),
  rec("swirly-bongoL", "hand", "swirly", "tomL"),
  rec("swirly-djembe", "hand", "swirly", "tomL"),
  rec("swirly-cajon", "hand", "swirly", "cajonBass"),
  // Percussió de mà de la VCSL (gravada, CC0)
  rec("vcsl-cajon-bass", "hand", "vcsl", "cajonBass"),
  rec("vcsl-cajon-slap", "hand", "vcsl", "cajonSlap"),
  rec("vcsl-cajon-tap", "hand", "vcsl", "rim"),
  rec("vcsl-clap", "clap", "vcsl", "808clap"),
  rec("vcsl-cowbell", "hand", "vcsl", "808cow"),
  rec("vcsl-conga", "hand", "vcsl", "tomL"),
  rec("vcsl-quinto", "hand", "vcsl", "tomH"),
  rec("vcsl-bongoH", "hand", "vcsl", "tomH"),
  rec("vcsl-bongoL", "hand", "vcsl", "tomL"),
  rec("vcsl-tambourine", "shaker", "vcsl", "shaker"),
  rec("vcsl-tamb-shake", "shaker", "vcsl", "shaker"),
  rec("vcsl-shaker", "shaker", "vcsl", "shaker"),
  rec("vcsl-agogoH", "hand", "vcsl", "808cow"),
  rec("vcsl-agogoL", "hand", "vcsl", "808cow"),
  rec("vcsl-claves", "hand", "vcsl", "808rim"),
  rec("vcsl-woodblock", "hand", "vcsl", "808rim"),
  rec("vcsl-guiro", "shaker", "vcsl", "shaker"),
  // Virtuosity Drums (gravada, CC0)
  vir("kick", "kick", "kick"),
  vir("snare", "snare", "snare"),
  vir("rim", "rim", "rim"),
  vir("hhc", "hihat", "hhc"),
  vir("hho", "hihat", "hho"),
  vir("ride", "cymbal", "ride"),
  vir("crash", "cymbal", "crash"),
  vir("tomH", "tom", "tomH"),
  vir("tomL", "tom", "tomL"),
  vir("shaker", "shaker", "shaker"),
  // Sintetitzada (l'antiga)
  syn("syn-kick", "kick", "synth", "kick"),
  syn("syn-snare", "snare", "synth", "snare"),
  syn("syn-rim", "rim", "synth", "rim"),
  syn("syn-hhc", "hihat", "synth", "hhc"),
  syn("syn-hho", "hihat", "synth", "hho"),
  syn("syn-ride", "cymbal", "synth", "ride"),
  syn("syn-crash", "cymbal", "synth", "crash"),
  syn("syn-tomH", "tom", "synth", "tomH"),
  syn("syn-tomL", "tom", "synth", "tomL"),
  syn("syn-shaker", "shaker", "synth", "shaker"),
  // Caixó sintetitzat
  syn("cajon-bass", "hand", "synth", "cajonBass"),
  syn("cajon-slap", "hand", "synth", "cajonSlap"),
  // Caixes de ritmes clàssiques (sintetitzades)
  syn("808-kick", "kick", "808", "808kick"),
  syn("808-snare", "snare", "808", "808snare"),
  syn("808-clap", "clap", "808", "808clap"),
  syn("808-rim", "rim", "808", "808rim"),
  syn("808-hhc", "hihat", "808", "808hhc"),
  syn("808-hho", "hihat", "808", "808hho"),
  syn("808-cow", "hand", "808", "808cow"),
  syn("808-tomH", "tom", "808", "808tomH"),
  syn("808-tomL", "tom", "808", "808tomL"),
  syn("909-kick", "kick", "909", "909kick"),
  syn("909-snare", "snare", "909", "909snare"),
  syn("909-clap", "clap", "909", "909clap"),
  syn("909-rim", "rim", "909", "909rim"),
  syn("909-hhc", "hihat", "909", "909hhc"),
  syn("909-hho", "hihat", "909", "909hho"),
  syn("909-ride", "cymbal", "909", "909ride"),
  syn("909-crash", "cymbal", "909", "909crash"),
  syn("909-tomH", "tom", "909", "909tomH"),
  syn("909-tomL", "tom", "909", "909tomL"),
]

const BY_ID = new Map(DRUM_SOUNDS.map((s) => [s.id, s]))

export function drumSound(id: string | undefined): DrumSound | null {
  return (id && BY_ID.get(id)) || null
}

export interface DrumKit {
  /** So de cada fila fixa (les que no hi són: el so del kit per defecte). */
  pieces: Partial<Record<DrumLane, string>>
}

/** Kits (presets): el «timbre» de la pista de bateria. */
const RUSTY: Partial<Record<DrumLane, string>> = {
  kick: "rusty-kick", snare: "rusty-snare", rim: "rusty-rim", hhc: "rusty-hhc", hho: "rusty-hho",
  ride: "rusty-ride", crash: "rusty-crash", tomH: "rusty-tomH", tomL: "rusty-tomL", shaker: "vcsl-shaker",
}

export const DRUM_KITS: Record<string, DrumKit> = {
  rusty: { pieces: RUSTY },
  "rusty-brush": { pieces: { ...RUSTY, snare: "rusty-snare-brush", hhc: "rusty-hhc-brush", ride: "rusty-ride-brush" } },
  swirly: {
    pieces: {
      kick: "swirly-kick", snare: "swirly-snare", rim: "swirly-rim", hhc: "swirly-hhc", hho: "swirly-hho",
      ride: "swirly-ride", crash: "swirly-crash", tomH: "swirly-tomH", tomL: "swirly-tomL", shaker: "vcsl-shaker",
    },
  },
  cajon: {
    pieces: {
      kick: "vcsl-cajon-bass", snare: "vcsl-cajon-slap", rim: "vcsl-cajon-tap", shaker: "vcsl-shaker",
      hhc: "vcsl-shaker", hho: "vcsl-tamb-shake", ride: "vcsl-tambourine", crash: "rusty-crash",
      tomH: "vcsl-bongoH", tomL: "vcsl-bongoL",
    },
  },
  kit: {
    pieces: Object.fromEntries(
      (["kick", "snare", "rim", "hhc", "hho", "ride", "crash", "tomH", "tomL", "shaker"] as const).map((l) => [l, `vir-${l}`]),
    ),
  },
  synth: {
    pieces: Object.fromEntries(
      (["kick", "snare", "rim", "hhc", "hho", "ride", "crash", "tomH", "tomL", "shaker"] as const).map((l) => [l, `syn-${l}`]),
    ),
  },
  "808": {
    pieces: {
      kick: "808-kick", snare: "808-snare", rim: "808-rim", hhc: "808-hhc", hho: "808-hho",
      ride: "909-ride", crash: "909-crash", tomH: "808-tomH", tomL: "808-tomL", shaker: "syn-shaker",
    },
  },
  "909": {
    pieces: {
      kick: "909-kick", snare: "909-snare", rim: "909-rim", hhc: "909-hhc", hho: "909-hho",
      ride: "909-ride", crash: "909-crash", tomH: "909-tomH", tomL: "909-tomL", shaker: "syn-shaker",
    },
  },
}

export const DRUM_KIT_IDS = Object.keys(DRUM_KITS)

/** So per defecte d'una fila de percussió extra. */
export const DEFAULT_PERC_SOUND = "vcsl-conga"

/** So que toca una fila: el triat a l'estil, el del kit o, al final, el del kit per defecte. */
export function soundForLane(kit: string, lane: string, chosen: string | undefined): DrumSound {
  const own = drumSound(chosen)
  if (own) return own
  const k = DRUM_KITS[kit] ?? DRUM_KITS.rusty
  const fromKit = drumSound(k.pieces[lane as DrumLane]) ?? drumSound(DRUM_KITS.rusty.pieces[lane as DrumLane])
  return fromKit ?? drumSound(DEFAULT_PERC_SOUND)!
}
