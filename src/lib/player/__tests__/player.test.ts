/**
 * src/lib/player/__tests__/player.test.ts
 * Tests del motor pur del reproductor: estils, posicions, cronologia i arranjament.
 * Execució: npx tsx src/lib/player/__tests__/player.test.ts
 */

import { STYLE_IDS, defaultStyle, effectiveStyle } from "../styles.js"
import { builtinStyle, builtinStyles } from "../builtinStyles.js"
import { LANES, emptyStyle, fillsFor, normalizeStyle, patternById, stepsPerBar, type Pattern, type StyleDef, type StyleDefV2 } from "../styleModel.js"
import { addPattern, deletePattern } from "../styleEdit.js"
import { applyPreset, matchesPreset, presetFromTrack, presetSlug, unlinkPreset, type InstrumentPreset } from "../instrumentPresets.js"
import { DEFAULT_MUTE, ORGAN_PRESETS, muteOf, normalizeTrack, organOf } from "../styleModel.js"
import { bandResponse, eqResponse, flatEq } from "../eq.js"
import { DRUM_SOUNDS, soundForLane } from "../drumCatalog.js"
import { parseChord, voicingFor, topStrings, keysVoicing, TUNING } from "../voicings.js"
import { buildGrid, buildTimeline, barStartAt, indexAt, occurrenceAt } from "../timeline.js"
import { arrange } from "../arrange.js"
import { syncAnalysis } from "../../transcriber/sync.js"
import type { AnalysisCompact } from "../../schemas/transcriber.js"

// ── Utilitats de test ─────────────────────────────────────────────────────────

let failed = false

function assert(condition: boolean, message: string): void {
  if (!condition) {
    failed = true
    console.error(`  FALLA: ${message}`)
  }
}

function assertEqual(actual: unknown, expected: unknown, label: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failed = true
    console.error(`  FALLA: ${label}`)
    console.error(`    esperat: ${JSON.stringify(expected)}`)
    console.error(`    rebut:   ${JSON.stringify(actual)}`)
  }
}

function test(name: string, fn: () => void): void {
  console.log(`\n  ${name}`)
  fn()
}

/** Anàlisi amb temps regulars de `ibi` ms. `downbeats` per defecte: cada `perBar` temps des de 0. */
function analysis(opts: {
  chords: [number, number, string][]
  words?: [number, number, string][]
  durationMs?: number
  ibi?: number
  ts?: [number, number]
  downbeats?: number[]
  firstBeat?: number
}): AnalysisCompact {
  const ibi = opts.ibi ?? 500
  const duration = opts.durationMs ?? 20000
  const ts = opts.ts ?? [4, 4]
  const first = opts.firstBeat ?? 0
  const n = Math.floor((duration - first) / ibi)
  return {
    v: 2,
    source: { youtube_id: "test", duration_s: duration / 1000 },
    meta: { title: "Prova", artist: "Prova", language: "ca" },
    key: null,
    capo: 0,
    tempo: { bpm: 60000 / ibi, time_signature: ts },
    beats: {
      dt: Array.from({ length: n }, (_, i) => (i === 0 ? first : ibi)),
      downbeats: opts.downbeats ?? Array.from({ length: Math.ceil(n / ts[0]) }, (_, i) => i * ts[0]),
    },
    chords: opts.chords.map(([s, e, l]) => [s, e, l, 0.9, null] as [number, number, string, number, null]),
    words: (opts.words ?? []).map(([s, e, t]) => [s, e, t, 0.9] as [number, number, string, number]),
    lines: [],
    sections: [],
    lyrics_source: "db",
    models: {},
    stage_times_s: {},
    warnings: [],
  }
}

function sung(text: string, t0: number): [number, number, string][] {
  return text.split(" ").map((w, i) => [t0 + i * 500, t0 + i * 500 + 400, w])
}

// ── Tests ─────────────────────────────────────────────────────────────────────

console.log("Tests del reproductor — motor pur\n")

test("Catàleg d'estils: patrons ben formats", () => {
  assertEqual(STYLE_IDS.length, 15, "15 estils")
  const all = builtinStyles()
  assertEqual(all.map((x) => x.id), [...STYLE_IDS], "un per ID, en ordre")
  for (const st of all) {
    const n = stepsPerBar(st)
    assertEqual(st.v, 3, `${st.id}: v3`)
    assert(Boolean(patternById(st, "verse")?.events.length), `${st.id}: té estrofa`)
    assert(st.name.length > 0, `${st.id}: té nom`)
    for (const p of st.patterns) {
      for (const e of p.events) {
        assert(e.step >= 0 && e.step < p.bars * n, `${st.id}/${p.id}: franja ${e.step} dins el patró`)
        assert(LANES[e.track].includes(e.lane), `${st.id}/${p.id}: carril ${e.track}.${e.lane}`)
        assert(Boolean(st.tracks[e.track]), `${st.id}/${p.id}: la pista ${e.track} és a l'estil`)
      }
    }
    for (const [slot, id] of Object.entries(st.sectionMap)) {
      if (slot === "_end" && id === "") continue
      assertEqual(patternById(st, id)?.kind, "main", `${st.id}: ${slot} → patró de secció`)
    }
    const norm = normalizeStyle(st)
    assertEqual(JSON.stringify(norm), JSON.stringify(st), `${st.id}: normalitzar no canvia res`)
  }
  // Còpies independents
  const a = builtinStyle("pop")
  a.name = "x"
  assert(builtinStyle("pop").name !== "x", "builtinStyle retorna una còpia")
})

test("Estil per defecte i efectiu", () => {
  assertEqual(defaultStyle(4, false, 120), "pop", "4/4 viu → pop")
  assertEqual(defaultStyle(4, false, 70), "balada", "4/4 lent → balada")
  assertEqual(defaultStyle(3, false, 150), "vals", "3/4 → vals")
  assertEqual(defaultStyle(2, true, 50), "compost-arpegi", "6/8 lent")
  assertEqual(defaultStyle(2, true, 80), "compost-rasgueig", "6/8 viu")
  assertEqual(effectiveStyle("rumba", "pop", "balada"), { id: "rumba", source: "fixed" }, "el fixat mana")
  assertEqual(effectiveStyle(null, "havanera", "balada"), { id: "havanera", source: "detected" }, "detectat")
  assertEqual(effectiveStyle("xyz", "desconegut", "balada"), { id: "balada", source: "default" }, "IDs desconeguts → per defecte")
  assertEqual(
    effectiveStyle("meu", null, "pop", (id) => id === "meu"),
    { id: "meu", source: "fixed" },
    "un estil creat a l'admin també es pot fixar",
  )
})

test("Acords: qualitats i baixos", () => {
  assertEqual(parseChord("Am"), { root: 9, quality: "m", bass: null }, "Am")
  assertEqual(parseChord("Bbmaj7")?.quality, "maj7", "Bbmaj7")
  assertEqual(parseChord("F#m7b5")?.quality, "m7b5", "F#m7b5")
  assertEqual(parseChord("C9")?.quality, "7", "C9 → 7")
  assertEqual(parseChord("Em9")?.quality, "m7", "Em9 → m7")
  assertEqual(parseChord("Dsus")?.quality, "sus4", "Dsus → sus4")
  assertEqual(parseChord("Cmaj")?.quality, "maj", "Cmaj → maj")
  assertEqual(parseChord("C/E"), { root: 0, quality: "maj", bass: 4 }, "C/E")
  assertEqual(parseChord("C/C")?.bass, null, "baix igual a l'arrel")
  assertEqual(parseChord("N"), null, "no és un acord")
})

test("Posicions: obertes, cejilles i baix", () => {
  const c = voicingFor("C")!
  assertEqual(c.strings, [null, 48, 52, 55, 60, 64], "C obert")
  assertEqual(c.root, 1, "baix del C a la cinquena")
  const fsm = voicingFor("F#m")!
  assertEqual(fsm.strings, [42, 49, 54, 57, 61, 66], "F#m: cejilla de Mi al 2")
  const bb = voicingFor("Bb")!
  assertEqual(bb.strings[0], null, "Bb: forma de La (sense sisena)")
  assertEqual(bb.strings[1], 46, "Bb: arrel al trast 1 de la cinquena")
  const ce = voicingFor("C/E")!
  assertEqual(ce.strings[0], 40, "C/E: Mi greu a la sisena a l'aire")
  assertEqual(ce.root, 0, "C/E: el baix és la sisena")
  const d = voicingFor("D")!
  assertEqual(topStrings(d, 3), [3, 4, 5], "D: tres cordes agudes")
  // Totes les notes de totes les qualitats estan dins el registre de la guitarra
  for (const q of ["", "m", "7", "maj7", "m7", "m7b5", "dim", "dim7", "aug", "sus4", "sus2", "7sus4", "6", "m6", "add9", "5"]) {
    for (const r of ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]) {
      const v = voicingFor(r + q)
      assert(v !== null, `${r}${q}: té posició`)
      if (!v) continue
      const notes = v.strings.filter((n): n is number => n !== null)
      assert(notes.length >= 2, `${r}${q}: almenys dues cordes`)
      assert(notes.every((n, i) => n >= TUNING[0] && n <= TUNING[5] + 12 && (i === 0 || true)), `${r}${q}: registre`)
      const pcs = new Set(notes.map((n) => n % 12))
      assert(pcs.has(parseChord(r + q)!.root), `${r}${q}: hi sona l'arrel`)
    }
  }
})

test("Graella: compassos, anacrusi i 6/8", () => {
  // 4/4 amb anacrusi d'un temps: el primer temps fort és el temps 1
  const a = analysis({ chords: [], durationMs: 6000, downbeats: [1, 5, 9] })
  const g = buildGrid(a)
  assertEqual(g.pulses[0].inBar, 3, "anacrusi: l'últim temps del compàs")
  assertEqual(g.pulses[0].bar, 0, "anacrusi: compàs 0")
  assertEqual([g.pulses[1].bar, g.pulses[1].inBar], [1, 0], "primer temps fort")
  assertEqual(g.pulses[2].inBar, 1, "segon temps")

  // 6/8: corxeres de 250 ms, 6 per compàs → 2 pulsacions de 750 ms per compàs
  const b = analysis({ chords: [], durationMs: 6000, ibi: 250, ts: [6, 8] })
  const g6 = buildGrid(b)
  assert(g6.compound, "6/8 és compost")
  assertEqual(g6.pulsesPerBar, 2, "2 pulsacions per compàs")
  assertEqual(g6.pulses.slice(0, 3).map((p) => [p.t, p.inBar]), [[0, 0], [750, 1], [1500, 0]], "pulsacions cada 3 corxeres")
  assertEqual(g6.pulses[0].dur, 750, "durada de la pulsació")

  // Compàs irregular: un compàs de 2 temps enmig del 4/4
  const c = analysis({ chords: [], durationMs: 6000, downbeats: [0, 4, 6, 10] })
  const gc = buildGrid(c)
  const bar2 = gc.pulses.filter((p) => p.bar === 2)
  assertEqual(bar2.map((p) => p.inBar), [0, 1], "compàs irregular de 2")
  assertEqual(bar2[0].perBar, 2, "perBar del compàs irregular")
})

const WORDS = [...sung("Hola com estàs avui", 6000), ...sung("molt bé gràcies", 10000)]
const CHORDS: [number, number, string][] = [
  [0, 6000, "E"],
  [6000, 8000, "Am"],
  [8000, 10000, "F"],
  [10000, 14000, "G"],
  [14000, 24000, "C"],
]

test("Cronologia: acords del content, farciment i aturades", () => {
  const an = analysis({ chords: CHORDS, words: WORDS, durationMs: 24000 })
  const content = "<ch>Am</ch>Hola com <ch>F</ch>estàs avui\n<ch>G</ch>molt bé gràcies"
  const sync = syncAnalysis(an, content)
  const tl = buildTimeline(an, sync)
  const labels = tl.chords.map((c) => [c.label, c.source])
  // Intro de 3 compassos (6 s) sense acords escrits → la de l'anàlisi (E); final llarg → C
  assertEqual(labels[0], ["E", "analysis"], "intro amb l'acord de l'anàlisi")
  assert(labels.some(([l, s]) => l === "Am" && s === "content"), "Am del content")
  assert(labels.some(([l, s]) => l === "C" && s === "analysis"), "final amb l'acord de l'anàlisi")
  assertEqual(tl.chords[tl.chords.length - 1].label, null, "s'acaba amb silenci")
  assertEqual(tl.firstChordT, 0, "comença a l'intro")

  // Aturada: 2 s sense acords a l'anàlisi enmig d'un acord escrit
  const stop = analysis({
    chords: [[0, 4000, "Am"], [6000, 12000, "Am"]],
    words: sung("una dues tres quatre cinc sis set vuit", 0),
  })
  const tl2 = buildTimeline(stop, syncAnalysis(stop, "<ch>Am</ch>una dues tres quatre cinc sis set vuit"))
  assertEqual(
    tl2.chords.map((c) => [c.label, c.t]),
    [["Am", 0], [null, 4000], ["Am", 6000], [null, 12000]],
    "s'apaga a l'aturada i hi torna",
  )
})

test("Cronologia: consultes", () => {
  const items = [{ t: 0 }, { t: 100 }, { t: 200 }]
  assertEqual(indexAt(items, -5), -1, "abans de tot")
  assertEqual(indexAt(items, 150), 1, "entremig")
  assertEqual(indexAt(items, 999), 2, "després de tot")
  const an = analysis({ chords: CHORDS, words: WORDS, durationMs: 24000 })
  const tl = buildTimeline(an, syncAnalysis(an, "<ch>Am</ch>Hola com <ch>F</ch>estàs avui\n<ch>G</ch>molt bé gràcies"))
  assertEqual(occurrenceAt(tl.occurrences, 6500), 0, "primera línia")
  assertEqual(occurrenceAt(tl.occurrences, 10500), 1, "segona línia")
  assertEqual(occurrenceAt(tl.occurrences, 1000), -1, "a l'intro no se'n canta cap")
  assertEqual(barStartAt(tl, 7300), 6000, "inici del compàs")
})

test("Arranjament: atacs per compàs segons l'estil", () => {
  const an = analysis({ chords: [[0, 20000, "G"]], durationMs: 8000 })
  const tl = buildTimeline(an, syncAnalysis(an, ""))
  const bar = (id: (typeof STYLE_IDS)[number]) =>
    arrange(tl, { style: builtinStyle(id), pitchShift: 0 }).filter((e) => e.track === "acoustic" && e.t >= 2000 - 10 && e.t < 4000 - 10)
  // Pop "D! . D U . U D U": 5 rasguejos, 2 de 6 cordes avall (G té 6 cordes) i 3 de 4 amunt... i 1 avall de 6
  const pop = bar("pop")
  assertEqual(pop.length, 6 * 3 + 4 * 3, "pop: 3 rasguejos avall de 6 cordes i 3 amunt de 4")
  const balada = bar("balada")
  assertEqual(balada.length, 8, "balada: 8 notes (p i m a p a m i)")
  assert(balada.every((e) => !e.bright), "balada: amb els dits")
  const vals = arrange(tl, { style: builtinStyle("vals"), pitchShift: 0 }).filter((e) => e.track === "bass")
  assert(vals.length > 0, "vals: baix a cada compàs")
  const lliure = arrange(tl, { style: builtinStyle("lliure"), pitchShift: 0 }).filter((e) => e.track === "acoustic")
  assertEqual(lliure.length, 6, "lliure: un sol rasgueig")
  // Clic a cada temps, el fort al primer
  const clicks = arrange(tl, { style: builtinStyle("pop"), pitchShift: 0 }).filter((e) => e.track === "click")
  assertEqual(clicks.length, tl.beats.length, "un clic per temps")
  assertEqual(clicks[0].sound, "clickStrong", "temps fort")
})

test("Arranjament: transposició, canvis fora de franja i cordes", () => {
  const an = analysis({ chords: [[0, 2300, "C"], [2300, 8000, "G"]], durationMs: 8000 })
  const tl = buildTimeline(an, syncAnalysis(an, ""))
  // Balada: franges de corxera (250 ms); el canvi a 2300 cau entre 2250 i 2500 → 2250
  const ev = arrange(tl, { style: builtinStyle("balada"), pitchShift: 0 }).filter((e) => e.track === "acoustic")
  const at = ev.filter((e) => Math.abs(e.t - 2250) < 10)
  assertEqual(at.length, 1, "al canvi s'hi toca la nota del patró (la franja no és buida: sense farciment)")
  assertEqual(at[0].midi, 55, "dit i del G (tercera corda a l'aire)")
  // Les notes del C que sonaven s'apaguen al canvi
  const before = ev.filter((e) => e.t < 2240)
  assert(before.every((e) => e.t + e.dur <= 2250 + 30), "el canvi d'acord apaga les cordes")
  // Transposició: +2 → D (el baix del D és la quarta a l'aire, 50)
  const up = arrange(tl, { style: builtinStyle("balada"), pitchShift: 2 }).filter((e) => e.track === "acoustic")
  assertEqual(up[0].midi, 50, "+2: el primer baix és el del D")
  // Groove: accent zero a totes les franges menys la primera → intensitats més baixes
  const flat = arrange(tl, { style: builtinStyle("pop"), pitchShift: 0 })
  const shaped = arrange(tl, {
    style: builtinStyle("pop"),
    pitchShift: 0,
    groove: { slots_per_beat: 4, low: [], mid: [1, ...Array(15).fill(0)], high: [] },
  })
  const sum = (es: typeof flat) => es.filter((e) => e.track === "acoustic").reduce((n, e) => n + e.vel, 0)
  assert(sum(shaped) < sum(flat), "l'empremta de groove baixa les franges sense accent")
})

/** Patró de prova. */
function pat(id: string, events: Pattern["events"], over: Partial<Pattern> = {}): Pattern {
  return { id, name: id, kind: id.startsWith("fill") ? "fill" : "main", bars: 1, events, ...over }
}

/** Estil de prova: només les pistes i els patrons que es donen, sense humanització. */
function testStyle(patterns: Pattern[], over: Partial<StyleDef> = {}): StyleDef {
  const base = emptyStyle("prova", "Prova")
  const verse = patterns.find((p) => p.kind === "main")?.id ?? "verse"
  return {
    ...base,
    humanize: { ms: 0, vel: 0 },
    tracks: {
      acoustic: { timbre: "steel", level: 1 },
      keys: { timbre: "piano", level: 1, fill: "chord" },
      bass: { timbre: "finger", level: 1 },
      drums: { timbre: "kit", level: 1 },
    },
    patterns,
    sectionMap: Object.fromEntries(Object.keys(base.sectionMap).map((k) => [k, k === "_end" ? "" : verse])) as StyleDef["sectionMap"],
    transitions: { fillBefore: "pattern-change", crashOnSection: true, outroRing: false },
    ...over,
  }
}

test("Model v3: migració dels estils v2", () => {
  const v2: StyleDefV2 = {
    v: 2,
    id: "vell",
    name: "Vell",
    feel: "simple",
    meters: [4],
    bpm: [80, 120],
    pulses: 4,
    sub: 2,
    swing: 0,
    humanize: { ms: 4, vel: 0.06 },
    tracks: { keys: { timbre: "organ", level: 0.5 }, drums: { timbre: "cajon", level: 0.6 } },
    patterns: {
      verse: { bars: 1, events: [{ step: 0, track: "keys", lane: "8", vel: 0.7 }] },
      chorus: { bars: 1, events: [] },
      intro: { bars: 2, events: [{ step: 0, track: "drums", lane: "kick", vel: 0.9 }] },
      fill: { bars: 1, events: [{ step: 4, track: "drums", lane: "snare", vel: 0.8 }] },
    },
    sectionMap: { Estrofa: "verse", Tornada: "chorus", Intro: "intro" },
    transitions: { fillBefore: "role-change", crashOnSection: true, outroRing: true },
  }
  const st = normalizeStyle(v2)
  assertEqual(st.v, 3, "v3")
  assertEqual(st.patterns.map((p) => `${p.id}:${p.kind}`), ["verse:main", "intro:main", "fill:fill"], "patrons amb contingut, la tornada buida fora")
  assertEqual(st.sectionMap.Tornada, "verse", "tornada sense patró → estrofa")
  assertEqual(st.sectionMap.Intro, "intro", "intro")
  assertEqual(st.sectionMap._start, "intro", "abans de la primera secció: la intro")
  assertEqual(st.sectionMap._end, "", "sense outro: continua l'última")
  assertEqual(st.transitions.fillBefore, "pattern-change", "role-change → pattern-change")
  assertEqual(st.tracks.keys?.timbre, "organ-jazz", "orgue → Hammond")
  assertEqual(patternById(st, "verse")?.events[0].lane, "R+", "carril 8 del teclat → R+")
  assertEqual(st.tracks.drums?.timbre, "cajon", "el kit es conserva")
})

test("Model v3: operacions de l'editor", () => {
  let st = testStyle([pat("verse", []), pat("chorus", []), pat("fill-a", [], { to: ["chorus"] })])
  st = { ...st, sectionMap: { ...st.sectionMap, Tornada: "chorus" } }
  const added = addPattern(st, "main", "Pont càlid")
  assertEqual(added.id, "pont-calid", "ID a partir del nom")
  assertEqual(added.style.patterns.map((p) => p.id), ["verse", "chorus", "pont-calid", "fill-a"], "després dels de secció")
  const del = deletePattern(st, "chorus")!
  assertEqual(del.sectionMap.Tornada, "verse", "les seccions passen al primer patró")
  assertEqual(patternById(del, "fill-a")?.to, [], "el fill deixa de nomenar-lo")
  assertEqual(deletePattern(testStyle([pat("verse", [])]), "verse"), null, "no es pot esborrar l'últim de secció")
})

test("Arranjament v3: patró per secció, fill i crash", () => {
  const words = [...sung("una dues tres quatre", 0), ...sung("cinc sis set vuit", 8000)]
  const an = analysis({ chords: [[0, 8000, "C"], [8000, 16000, "G"]], words, durationMs: 16000 })
  const content = "<sec>Estrofa</sec>\n<ch>C</ch>una dues tres quatre\n<sec>Tornada</sec>\n<ch>G</ch>cinc sis set vuit"
  const tl = buildTimeline(an, syncAnalysis(an, content))
  assertEqual(tl.sections.length, 2, "dues seccions sincronitzades")
  const st = testStyle([
    pat("verse", [{ step: 0, track: "drums", lane: "kick", vel: 0.9 }, { step: 0, track: "bass", lane: "R", vel: 0.8 }]),
    pat("chorus", [{ step: 0, track: "drums", lane: "snare", vel: 0.9 }]),
    pat("fill", [{ step: 6, track: "drums", lane: "tomL", vel: 0.9 }]),
  ])
  const ev = arrange(tl, { style: st, pitchShift: 0, sectionPatterns: ["verse", "chorus"] }).filter((e) => e.track === "drums")
  const at = (piece: string, from: number, to: number) => ev.filter((e) => e.piece === piece && e.t >= from && e.t < to).length
  assertEqual(at("kick", 0, 6000), 3, "estrofa: el bombo del patró a cada compàs")
  assertEqual(at("snare", 0, 7990), 0, "estrofa: cap caixa")
  assert(at("snare", 8000, 16000) >= 3, "tornada: la caixa del seu patró")
  assertEqual(at("tomL", 6000, 8000), 1, "fill a l'últim compàs abans de la tornada")
  assertEqual(at("kick", 6000, 8000), 0, "el fill substitueix tota la pista de bateria")
  assertEqual(at("tomL", 0, 6000) + at("tomL", 8000, 16000), 0, "fill només a la frontera")
  const bassIn = arrange(tl, { style: st, pitchShift: 0, sectionPatterns: ["verse", "chorus"] })
    .filter((e) => e.track === "bass" && e.t >= 6000 && e.t < 7990)
  assertEqual(bassIn.length, 1, "les pistes que el fill no toca continuen amb el patró")
  assertEqual(at("crash", 7990, 8010), 1, "crash al primer temps de la tornada")
  assert(ev.every((e) => e.sample === soundForLane("kit", e.piece ?? "", undefined).id), "cada cop porta el so del kit")
  // Sense patrons per secció: totes fan l'estrofa i no hi ha fill (el patró no canvia)
  const flat = arrange(tl, { style: st, pitchShift: 0 }).filter((e) => e.track === "drums")
  assertEqual(flat.filter((e) => e.piece === "tomL").length, 0, "mateix patró: cap fill")
  // Un patró que no existeix → el de l'estrofa
  const nc = arrange(tl, { style: st, pitchShift: 0, sectionPatterns: ["verse", "no-hi-es"] })
  assert(nc.filter((e) => e.piece === "kick" && e.t >= 8000).length >= 3, "patró desconegut → estrofa")
})

test("Arranjament v3: fills per destí i rotació", () => {
  const an = analysis({ chords: [[0, 16000, "C"]], durationMs: 16000 })
  const tl = { ...buildTimeline(an, syncAnalysis(an, "")) }
  // Quatre seccions d'un compàs de 2 s: A B A B
  tl.sections = [0, 1, 2, 3].map((i) => ({ block: i, rep: 0, start: i * 2000, end: (i + 1) * 2000 }))
  const st = testStyle([
    pat("a", [{ step: 0, track: "drums", lane: "kick", vel: 0.9 }]),
    pat("b", [{ step: 0, track: "drums", lane: "kick", vel: 0.9 }]),
    pat("fill-1", [{ step: 6, track: "drums", lane: "tomH", vel: 0.9 }], { to: ["b"] }),
    pat("fill-2", [{ step: 6, track: "drums", lane: "tomL", vel: 0.9 }], { to: ["b"] }),
    pat("fill-cap-a", [{ step: 6, track: "drums", lane: "rim", vel: 0.9 }]),
  ])
  assertEqual(fillsFor(st, "b").map((p) => p.id), ["fill-1", "fill-2"], "fills que van cap a b")
  assertEqual(fillsFor(st, "a").map((p) => p.id), ["fill-cap-a"], "cap a a: els oberts")
  const ev = arrange(tl, { style: st, pitchShift: 0, sectionPatterns: ["a", "b", "a", "b"] }).filter((e) => e.track === "drums")
  const piece = (from: number) => ev.find((e) => e.t >= from + 1400 && e.t < from + 2000)?.piece
  assertEqual(piece(0), "tomH", "1a vegada cap a b: fill-1")
  assertEqual(piece(2000), "rim", "cap a a: el fill obert")
  assertEqual(piece(4000), "tomL", "2a vegada cap a b: fill-2 (rotació)")
})

test("Arranjament v3: farciment, octaves, durada i carrils del teclat", () => {
  const an = analysis({ chords: [[0, 2000, "C"], [2000, 8000, "G"]], durationMs: 8000 })
  const tl = buildTimeline(an, syncAnalysis(an, ""))
  // Farciment: només on la pista no té cap nota
  const arp = testStyle([pat("verse", [{ step: 0, track: "acoustic", lane: "1", vel: 0.5 }])])
  arp.tracks.acoustic = { timbre: "steel", level: 1, fill: "D" }
  const ga = arrange(tl, { style: arp, pitchShift: 0 }).filter((e) => e.track === "acoustic" && Math.abs(e.t - 2000) < 40)
  assertEqual(ga.length, 1, "el canvi cau en una nota del patró: no hi posa el farciment")
  const half = testStyle([pat("verse", [{ step: 2, track: "acoustic", lane: "1", vel: 0.5 }])])
  half.tracks.acoustic = { timbre: "steel", level: 1, fill: "D" }
  const gb = arrange(tl, { style: half, pitchShift: 0 }).filter((e) => e.track === "acoustic" && Math.abs(e.t - 2000) < 80)
  assertEqual(gb.length, 6, "el canvi cau en una franja buida: rasgueig de farciment")
  // Octava del baix
  const bassSt = testStyle([pat("verse", [{ step: 0, track: "bass", lane: "R", vel: 0.8 }])])
  const b0 = arrange(tl, { style: bassSt, pitchShift: 0 }).find((e) => e.track === "bass")!
  bassSt.tracks.bass = { timbre: "finger", level: 1, octave: 1 }
  const b1 = arrange(tl, { style: bassSt, pitchShift: 0 }).find((e) => e.track === "bass")!
  assertEqual(b1.midi - b0.midi, 12, "octava +1: dotze semitons")
  // Durada de la guitarra
  const lenSt = testStyle([pat("verse", [{ step: 0, track: "acoustic", lane: "D", vel: 0.8, len: 2 }])])
  const g = arrange(tl, { style: lenSt, pitchShift: 0 }).filter((e) => e.track === "acoustic" && e.t < 100)
  assert(g.length === 5 && g.every((e) => e.dur < 600), "rasgueig amb durada: s'apaga a les dues franges")
  // Carrils del teclat amb octava amunt
  const keys = testStyle([
    pat("verse", [
      { step: 0, track: "keys", lane: "R", vel: 0.8, len: 1 },
      { step: 1, track: "keys", lane: "R+", vel: 0.8, len: 1 },
      { step: 2, track: "keys", lane: "3++", vel: 0.8, len: 1 },
    ]),
  ])
  const k = arrange(tl, { style: keys, pitchShift: 0 }).filter((e) => e.track === "keys" && e.t < 900).map((e) => e.midi)
  assertEqual(k, [48, 60, 76], "R, R+ i 3++ de C")
})

test("Arranjament v2: swing, teclat i baix", () => {
  const an = analysis({ chords: [[0, 2000, "C"], [2000, 8000, "G"]], durationMs: 8000 })
  const tl = buildTimeline(an, syncAnalysis(an, ""))
  // Swing: les corxeres senars es retarden un terç de franja (250 ms → 83 ms)
  const sw = testStyle([pat("verse", [0, 1, 2, 3].map((k) => ({ step: k, track: "drums" as const, lane: "hhc", vel: 0.5 })))], { swing: 1 / 3 })
  const hh = arrange(tl, { style: sw, pitchShift: 0 }).filter((e) => e.piece === "hhc" && e.t < 1000).map((e) => Math.round(e.t))
  assertEqual(hh, [0, 333, 500, 833], "swing a les franges senars")

  // Teclat: conducció de veus
  assertEqual(keysVoicing("C", null), [60, 64, 67], "C al centre")
  assertEqual(keysVoicing("F", [60, 64, 67]), [60, 65, 69], "C → F: C F A")
  assertEqual(keysVoicing("G", [60, 64, 67]), [59, 62, 67], "C → G: B D G")
  const kv = keysVoicing("Am7", null)!
  assertEqual(kv.length, 4, "Am7: quatre notes")
  assert(kv[0] >= 52 && kv[kv.length - 1] <= 76, "dins el registre")
  // Un canvi en una franja sense acord de teclat hi posa el farciment
  const keysSt = testStyle([pat("verse", [{ step: 0, track: "keys", lane: "chord", vel: 0.6, len: 8 }])])
  const kev = arrange(tl, { style: keysSt, pitchShift: 0 }).filter((e) => e.track === "keys")
  assertEqual(kev.filter((e) => Math.abs(e.t - 2000) < 10).length, 3, "acord del teclat al canvi")
  assert(kev.filter((e) => e.t < 1990).every((e) => e.t + e.dur <= 2000 + 30), "el canvi apaga l'acord anterior")

  // Baix: aproximació cromàtica a l'acord següent (G, baix 31 → 30)
  const bassSt = testStyle([pat("verse", [{ step: 0, track: "bass", lane: "R", vel: 0.8 }, { step: 6, track: "bass", lane: ">", vel: 0.7 }])])
  const bev = arrange(tl, { style: bassSt, pitchShift: 0 }).filter((e) => e.track === "bass")
  const approach = bev.find((e) => Math.abs(e.t - 1500) < 5)
  assertEqual(approach?.midi, 30, "nota d'aproximació un semitò per sota del G")
  const later = bev.find((e) => Math.abs(e.t - 3500) < 5)
  assertEqual(later?.midi, 31, "sense canvi a prop: l'arrel")
})

test("Arranjament v2: el final es deixa sonar", () => {
  const an = analysis({ chords: [[0, 8000, "G"]], durationMs: 8000 })
  const tl = buildTimeline(an, syncAnalysis(an, ""))
  const st = builtinStyle("pop")
  const ev = arrange(tl, { style: st, pitchShift: 0 }).filter((e) => e.track === "acoustic")
  const lastBar = ev.filter((e) => e.t >= 6000 - 10)
  assertEqual(lastBar.length, 6, "l'últim compàs: un sol rasgueig")
  assert(lastBar.every((e) => e.dur > 2000), "que sona fins al final")
  st.transitions.outroRing = false
  const open = arrange(tl, { style: st, pitchShift: 0 }).filter((e) => e.track === "acoustic" && e.t >= 6000 - 10)
  assert(open.length > 6, "sense outroRing: el patró continua")
})

test("EQ: resposta de les bandes", () => {
  const flat = eqResponse(flatEq(), [100, 1000, 10000])
  assert(flat.every((g) => Math.abs(g) < 1e-6), "EQ pla: 0 dB")
  const peak = { type: "peaking" as const, f: 1000, g: 6, q: 1, on: true }
  assert(Math.abs(bandResponse(peak, 1000) - 6) < 0.05, "pic: +6 dB al centre")
  assert(Math.abs(bandResponse(peak, 100)) < 0.5, "pic: lluny del centre, gairebé res")
  const low = { type: "lowshelf" as const, f: 200, g: -8, q: 0.71, on: true }
  assert(Math.abs(bandResponse(low, 20) + 8) < 0.3, "prestatge greu: -8 dB a baix")
  assert(Math.abs(bandResponse(low, 200) + 4) < 0.3, "prestatge greu: la meitat a la freqüència")
  const hp = { type: "highpass" as const, f: 100, g: 0, q: 0.71, on: true }
  assert(Math.abs(bandResponse(hp, 100) + 3) < 0.2, "passaalt: -3 dB al tall")
  assert(bandResponse(hp, 25) < -20, "passaalt: talla els greus")
  assertEqual(new Set(DRUM_SOUNDS.map((d) => d.id)).size, DRUM_SOUNDS.length, "IDs del catàleg únics")
})

test("Presets d'instrument, orgue i mute", () => {
  // Orgue: només amb timbre d'orgue; valors dins els límits
  const keys = normalizeTrack("keys", {
    timbre: "organ-rock",
    level: 1,
    organ: { ...structuredClone(ORGAN_PRESETS["organ-rock"]), drawbars: [9, 8, 8, -1, 4, 4, 0, 0, 6], leslie: { ...ORGAN_PRESETS["organ-rock"].leslie, fast: 40 } },
  })
  assertEqual(keys.organ?.drawbars, [8, 8, 8, 0, 4, 4, 0, 0, 6], "tirants: 0–8")
  assertEqual(keys.organ?.leslie.fast, 10, "Leslie ràpid: màxim 10 Hz")
  assert(normalizeTrack("keys", { timbre: "piano", level: 1, organ: ORGAN_PRESETS["organ-jazz"] }).organ === undefined, "piano: sense orgue")
  assertEqual(organOf({ timbre: "organ-gospel" }).leslie.mode, "fast", "sense retocs: el preset del timbre")
  // Mute: només a les guitarres, límits
  const ac = normalizeTrack("acoustic", { timbre: "steel", level: 1, mute: { ...DEFAULT_MUTE, tone: 50, decay: 5000 } })
  assertEqual([ac.mute?.tone, ac.mute?.decay], [300, 800], "mute: to i cua dins els límits")
  assert(normalizeTrack("bass", { timbre: "finger", level: 1, mute: DEFAULT_MUTE }).mute === undefined, "baix: sense mute")
  assertEqual(muteOf(undefined), DEFAULT_MUTE, "mute per defecte")
  // Presets: sense farciment ni enllaç; aplicar-lo conserva el farciment i l'enllaça
  const track = { timbre: "drive", level: 1.2, fill: "D", octave: 1, amp: { gain: 0.7, bass: 0, mid: 0.2, treble: 0, level: 1 }, preset: "vell" }
  const def = presetFromTrack("electric", track)
  assert(!("fill" in def) && !("preset" in def), "el preset no guarda el farciment ni l'enllaç")
  const preset: InstrumentPreset = { id: "rock-gras", name: "Rock gras", track: "electric", def }
  const applied = applyPreset({ timbre: "clean", level: 0.5, fill: "U" }, preset)
  assertEqual([applied.timbre, applied.level, applied.fill, applied.preset, applied.octave], ["drive", 1.2, "U", "rock-gras", 1], "aplicar")
  assert(matchesPreset("electric", applied, preset), "acabat d'aplicar: coincideix")
  assert(!matchesPreset("electric", { ...applied, level: 1 }, preset), "un altre nivell: modificat")
  assert(matchesPreset("electric", { ...applied, fill: "D" }, preset), "el farciment no compta")
  assert(!("preset" in unlinkPreset(applied)), "desenllaçar")
  assertEqual(presetSlug("Rock gràs!", new Set(["rock-gras"])), "rock-gras-2", "slug únic")
  // L'estil conserva l'enllaç en normalitzar-lo
  const st = normalizeStyle({ ...emptyStyle("x", "X"), tracks: { electric: applied } })
  assertEqual(st.tracks.electric?.preset, "rock-gras", "normalitzar conserva l'enllaç")
})

test("Arranjament: notes apagades marcades", () => {
  const an = analysis({ chords: [[0, 4000, "C"]], durationMs: 4000 })
  const tl = buildTimeline(an, syncAnalysis(an, ""))
  const only = (lane: string) =>
    arrange(tl, { style: testStyle([pat("verse", [{ step: 0, track: "acoustic", lane, vel: 0.8 }])]), pitchShift: 0 }).filter(
      (e) => e.track === "acoustic",
    )
  for (const lane of ["M", "P", "S", "s"]) {
    const evs = only(lane)
    assert(evs.length > 0 && evs.every((e) => e.short), `${lane}: notes curtes`)
  }
  const d = only("D")
  assert(d.length > 0 && d.every((e) => !e.short), "D: notes llargues")
})

// ── Resultat final ─────────────────────────────────────────────────────────────

console.log("")
if (failed) {
  console.error("Hi ha tests fallits. Revisa els errors de dalt.")
  process.exit(1)
} else {
  console.log("✓ Tots els tests han passat")
}
