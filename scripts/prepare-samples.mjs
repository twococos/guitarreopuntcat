#!/usr/bin/env node
/**
 * scripts/prepare-samples.mjs — Prepara les mostres dels instruments de l'acompanyament.
 *
 * Baixa de GitHub (totes CC0: sfzinstruments i la VCSL) només els fitxers que es fan servir, a
 * una carpeta FORA del repo (`SAMPLES_SRC`, per defecte <tmp>/canconer-samples), barreja els
 * micròfons de cada mostra en mono, la retalla amb una fosa, normalitza cada grup (un instrument,
 * o un kit sencer de bateria: es conserva la diferència entre capes de força i entre peces) i la
 * codifica en MP3. Escriu les sortides i el `manifest.json` a `public/audio/<dir>/` (vegeu
 * src/lib/player/sampler.ts i drumCatalog.ts). Als instruments melòdics, mesura la fonamental de
 * cada mostra i avisa si no coincideix amb la nota del manifest.
 *
 * Cal ffmpeg al PATH. Ús: node scripts/prepare-samples.mjs [id o prefix ...]
 *   p. ex. `piano`, `bass`, `steel`, `electric`, `drums/rusty`, `drums/` (totes les de bateria).
 * Si canvies les mostres d'un instrument que ja és publicat, puja la versió de la ruta (v2/).
 */

import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const OUT = join(ROOT, "public", "audio")
const SRC = process.env.SAMPLES_SRC ?? join(tmpdir(), "canconer-samples")
const PEAK_DB = -1
const BITRATE = "96k"

const REPOS = {
  osiris: { name: "sfzinstruments/Osiris_Piano", branch: "main" },
  bass: { name: "sfzinstruments/karoryfer.black-and-blue-basses", branch: "main" },
  virtuosity: { name: "sfzinstruments/virtuosity_drums", branch: "master" },
  rusty: { name: "sfzinstruments/karoryfer.big-rusty-drums", branch: "main" },
  swirly: { name: "sfzinstruments/karoryfer.swirly-drums", branch: "main" },
  guitars: { name: "sfzinstruments/karoryfer.black-and-green-guitars", branch: "main" },
  discord: { name: "sfzinstruments/Discord-SFZ-GM-Bank", branch: "master" },
  vcsl: { name: "sgossner/VCSL", branch: "master" },
}

// ── Utilitats ──────────────────────────────────────────────────────────────────

const PC = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const NOTE = { c: 0, db: 1, d: 2, eb: 3, e: 4, f: 5, gb: 6, g: 7, ab: 8, a: 9, bb: 10, b: 11 }
/** "e2" → 40, "bb3" → 58 (C4 = 60). */
const midiOf = (name) => {
  const m = /^([a-g]b?)(-?\d)$/.exec(name)
  if (!m) throw new Error(`Nota no vàlida: ${name}`)
  return NOTE[m[1]] + 12 * (Number(m[2]) + 1)
}
/** 40 → "e2". */
const nameOf = (midi) => `${["c", "db", "d", "eb", "e", "f", "gb", "g", "ab", "a", "bb", "b"][midi % 12]}${Math.floor(midi / 12) - 1}`

/** Llistat de fitxers d'un repositori (API de GitHub, desat a la cache). */
async function tree(repo) {
  const local = join(SRC, `${repo.name.replace("/", "_")}.tree.json`)
  if (existsSync(local)) return JSON.parse(readFileSync(local, "utf8"))
  const res = await fetch(`https://api.github.com/repos/${repo.name}/git/trees/${repo.branch}?recursive=1`, {
    headers: { "User-Agent": "canconer-samples" },
  })
  if (!res.ok) throw new Error(`Llistat de ${repo.name}: ${res.status}`)
  const data = await res.json()
  const paths = data.tree.filter((x) => x.type === "blob").map((x) => x.path)
  mkdirSync(SRC, { recursive: true })
  writeFileSync(local, JSON.stringify(paths))
  return paths
}

/**
 * Capes d'una peça de bateria a partir dels noms `…_vl<N>_rr<M>…`: `layers` capes repartides
 * (la més fluixa, la del mig i la més forta) i `rrs` alternances de cadascuna.
 *  - `dir`: carpeta on mirar; `re`: filtre del nom (amb el sufix del micròfon principal, si n'hi ha)
 *  - `mics(path)`: entrades a barrejar per a un fitxer del micròfon principal.
 */
async function layered(repo, { dir, re, mics, layers = 3, rrs = 2, minVel = 0.35 }) {
  const files = (await tree(repo)).filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/") && re.test(p))
  const parsed = files
    .map((p) => {
      const m = /_vl(\d+)_rr(\d+)/.exec(p)
      return m ? { p, vl: Number(m[1]), rr: Number(m[2]) } : null
    })
    .filter(Boolean)
  if (parsed.length === 0) throw new Error(`Cap mostra a ${dir} (${re})`)
  const vls = [...new Set(parsed.map((x) => x.vl))].sort((a, b) => a - b)
  const top = vls[vls.length - 1]
  // Capes: de `minVel` del màxim fins al màxim (les més fluixes de tot no es fan servir)
  const wanted = Array.from({ length: layers }, (_, i) => minVel + ((1 - minVel) * i) / Math.max(layers - 1, 1))
  const chosen = [...new Set(wanted.map((f) => vls.reduce((best, v) => (Math.abs(v - f * top) < Math.abs(best - f * top) ? v : best), vls[0])))]
  const out = []
  chosen.forEach((vl, i) => {
    const rr = parsed.filter((x) => x.vl === vl).sort((a, b) => a.rr - b.rr).slice(0, rrs)
    for (const x of rr) out.push({ vel: i === 0 ? 0 : [0, 0.45, 0.75][i] ?? i / chosen.length, inputs: mics(x.p), tag: `v${i + 1}r${x.rr}` })
  })
  return out
}

/** Una peça de bateria o percussió: un so del catàleg (`v1/drums/<id>`), del grup `group`. */
function drum(id, group, repo, dur, spec) {
  return {
    id: `drums/${id}`,
    dir: `v1/drums/${id}`,
    group,
    repo,
    async items() {
      const hits = typeof spec === "function" ? await spec() : spec
      return hits.map((h, i) => ({
        piece: "hit",
        vel: h.vel,
        out: `${h.tag ?? i + 1}.mp3`,
        dur,
        fade: Math.min(0.15, dur / 3),
        inputs: h.inputs,
      }))
    },
  }
}

/** Fitxers solts (VCSL i semblants): [nom, força mínima] dins una carpeta. */
const files = (dir, list) => list.map(([name, vel], i) => ({ vel, tag: `${i + 1}`, inputs: [{ path: `${dir}/${name}`, w: 1 }] }))

// ── Instruments melòdics ───────────────────────────────────────────────────────

/** Osiris Piano (Versilian Studios + Karoryfer, CC0). Noms amb C3 = 60. Tres micròfons barrejats. */
function piano() {
  const items = []
  for (let midi = 36; midi <= 84; midi++) {
    const pc = PC[midi % 12]
    if (!["C", "E", "G", "A"].includes(pc)) continue
    const name = `${pc}${Math.floor(midi / 12) - 2}`
    const dur = 4.5 - ((midi - 36) / 48) * 1.5
    for (const [vl, vel] of [[1, 0], [2, 0.55]]) {
      items.push({
        out: `${name.toLowerCase()}_v${vl}.mp3`,
        root: midi,
        vel,
        dur,
        fade: 0.4,
        inputs: ["A", "B", "C"].map((mic) => ({ path: `UC/${mic}/Piano_UC_Mic${mic}_${name}_vl${vl}.flac`, w: 1 / 3 })),
      })
    }
  }
  return { id: "piano", dir: "v1/piano", repo: REPOS.osiris, items: () => items }
}

/**
 * Black and Blue Basses, «darkblack» (Karoryfer, CC0): baix elèctric de cinc cordes amb els dits.
 * Els noms dels fitxers van una octava per sobre del so real (b1 sona B0, mesurat): l'arrel és la
 * del nom − 12. De E1 a G3, una mostra cada tercera menor.
 */
function bass() {
  const items = []
  for (let named = midiOf("e2"); named <= midiOf("g4"); named += 3) {
    const note = nameOf(named)
    for (const [dyn, vel] of [["mp", 0], ["f", 0.6]]) {
      items.push({
        out: `${note}_${dyn}.mp3`,
        root: named - 12,
        vel,
        dur: 2.6,
        fade: 0.3,
        inputs: [{ path: `Samples/darkblack/reg/darkblack_${note}_${dyn}_rr1.wav`, w: 1 }],
      })
    }
  }
  return { id: "bass", dir: "v1/bass", repo: REPOS.bass, items: () => items }
}

/** Guitarra acústica d'acer: Martin HD28 de Jeff Learman (Discord SFZ GM Bank, CC0 a l'SFZ). */
function steel() {
  const dir = "Discord GM/Melodic/026-Acoustic Guitar (steel)"
  const notes = [[40, "_E2"], [43, "_G2"], [46, "Bb2"], [49, "Db3"], [52, "_E3"], [55, "_G3"], [58, "Bb3"], [61, "Db4"], [64, "_E4"], [68, "Ab4"], [71, "_B4"], [74, "_D5"], [77, "_F5"], [80, "Ab5"], [83, "_B5"]]
  const items = notes.map(([root, n]) => ({
    out: `${nameOf(root)}.mp3`,
    root,
    vel: 0,
    dur: root < 60 ? 4.5 : root < 72 ? 3.5 : 2.5,
    fade: 0.5,
    inputs: [{ path: `${dir}/MartinGM2_0${root}_${n}_1.wav`, w: 1 }],
  }))
  return { id: "steel", dir: "v1/steel", repo: REPOS.discord, items: () => items }
}

/**
 * Guitarra elèctrica sense efectes (Gretsch Anniversary, «green» de Black And Green Guitars,
 * Karoryfer, CC0). Noms una octava per sobre del so real, com el baix. `twang`: nota normal (dues
 * forces); `staccato`: apagada (per al palm mute i els rasguejos curts).
 */
function electric(kind) {
  const items = []
  const art = kind === "stac" ? "staccato" : "twang"
  const folder = kind === "stac" ? "stac" : "ord"
  const dyns = kind === "stac" ? [["mf", 0]] : [["mf", 0], ["f", 0.62]]
  for (let named = midiOf("e3"); named <= midiOf("db7"); named += 3) {
    const note = nameOf(named)
    for (const [dyn, vel] of dyns) {
      items.push({
        out: `${note}_${dyn}.mp3`,
        root: named - 12,
        vel,
        dur: kind === "stac" ? 0.6 : named < midiOf("e5") ? 4 : 3,
        fade: kind === "stac" ? 0.1 : 0.5,
        // Les apagades no tenen dinàmiques al nom
        inputs: [{ path: `Samples/green/${folder}/${art}_${note}${kind === "stac" ? "" : `_${dyn}`}_rr1.wav`, w: 1 }],
      })
    }
  }
  return {
    id: kind === "stac" ? "electric-stac" : "electric",
    dir: kind === "stac" ? "v1/electric-stac" : "v1/electric",
    group: "electric",
    repo: REPOS.guitars,
    items: () => items,
  }
}

// ── Bateries i percussió ───────────────────────────────────────────────────────

/** Virtuosity Drums (Versilian Studios + Karoryfer, CC0): micro de prop + aeris + sala. */
function kit() {
  const mics = (close, ...rest) => [[close, 1], ["oh", 0.55], ["room", 0.35], ...rest]
  const hit = (piece, dir, name, vel, dur, micList) => ({
    piece,
    vel,
    out: `${piece}_${name.replace(/^[a-z]+_/, "")}.mp3`,
    dur,
    fade: Math.min(0.15, dur / 3),
    inputs: micList.map(([mic, w]) => ({ path: `Samples/${mic}/${dir}/${mic}_${name}.flac`, w })),
  })
  const shell = [["oh", 1], ["room", 0.45]]
  const items = [
    hit("kick", "kick", "kick_snoff_vl2_rr1", 0, 0.7, mics("kickmic")),
    hit("kick", "kick", "kick_snoff_vl2_rr2", 0, 0.7, mics("kickmic")),
    hit("kick", "kick", "kick_snoff_vl4_rr1", 0.6, 0.7, mics("kickmic")),
    hit("kick", "kick", "kick_snoff_vl4_rr2", 0.6, 0.7, mics("kickmic")),
    hit("snare", "snare", "snare_center_vl10", 0, 0.7, mics("snaremic")),
    hit("snare", "snare", "snare_center_vl11", 0, 0.7, mics("snaremic")),
    hit("snare", "snare", "snare_center_vl22", 0.45, 0.7, mics("snaremic")),
    hit("snare", "snare", "snare_center_vl23", 0.45, 0.7, mics("snaremic")),
    hit("snare", "snare", "snare_center_vl33", 0.75, 0.8, mics("snaremic")),
    hit("snare", "snare", "snare_center_vl35", 0.75, 0.8, mics("snaremic")),
    hit("rim", "snare", "snare_crossstick_vl8", 0, 0.35, mics("snaremic")),
    hit("rim", "snare", "snare_crossstick_vl14", 0.55, 0.35, mics("snaremic")),
    hit("hhc", "hh", "hh_closed_vl2_rr1", 0, 0.35, shell),
    hit("hhc", "hh", "hh_closed_vl2_rr2", 0, 0.35, shell),
    hit("hhc", "hh", "hh_closed_vl4_rr1", 0.6, 0.35, shell),
    hit("hhc", "hh", "hh_closed_vl4_rr2", 0.6, 0.35, shell),
    hit("hho", "hh", "hh_open_vl2_rr1", 0, 1.2, shell),
    hit("hho", "hh", "hh_open_vl3_rr1", 0.55, 1.2, shell),
    hit("ride", "ride", "ride_ride_vl2_rr1", 0, 2.5, shell),
    hit("ride", "ride", "ride_ride_vl2_rr2", 0, 2.5, shell),
    hit("ride", "ride", "ride_ride_vl3_rr1", 0.6, 2.5, shell),
    hit("crash", "crash", "crash_crash_vl2_rr1", 0, 3, shell),
    hit("crash", "crash", "crash_crash_vl3_rr1", 0.6, 3, shell),
    hit("tomH", "htom", "htom_center_vl6", 0, 1.2, shell),
    hit("tomH", "htom", "htom_center_vl13", 0.6, 1.2, shell),
    hit("tomL", "ltom", "ltom_center_vl6", 0, 1.3, shell),
    hit("tomL", "ltom", "ltom_center_vl13", 0.6, 1.3, shell),
    ...[["Shake1D_rr1", 0], ["Shake1D_rr2", 0], ["Shake1U_rr1", 0]].map(([name, vel], i) => ({
      piece: "shaker",
      vel,
      out: `shaker_${i + 1}.mp3`,
      dur: 0.35,
      fade: 0.1,
      inputs: [{ path: `Samples/perc/close/shaker/LShaker_${name}_Close.wav`, w: 1 }],
    })),
  ]
  return { id: "kit", dir: "v1/kit", repo: REPOS.virtuosity, items: () => items }
}

/** Big Rusty Drums (Karoryfer, CC0): micro de prop + aeris (els noms es repeteixen a cada carpeta). */
function rusty() {
  const R = REPOS.rusty
  const two = (base, close, other, w = 0.5) => (p) => [
    { path: p, w: 1 },
    { path: p.replace(`/${close}/`, `/${other}/`), w },
  ]
  const piece = (id, dur, base, close, other, re = /\.flac$/, opts = {}) =>
    drum(`rusty-${id}`, "rusty", R, dur, () => layered(R, { dir: `${base}/${close}`, re, mics: two(base, close, other, opts.w), ...opts }))
  const snare = (id, art, dur) =>
    drum(`rusty-${id}`, "rusty", R, dur, () =>
      layered(R, {
        dir: `Samples/snare_14/${art}/top`,
        re: /\.flac$/,
        mics: (p) => [
          { path: p, w: 1 },
          { path: p.replace("/top/", "/btm/"), w: 0.35 },
          { path: p.replace("/top/", "/oh/"), w: 0.5 },
        ],
      }),
    )
  return [
    piece("kick", 0.8, "Samples/kick_24/kick", "kick", "oh", /\.flac$/, { w: 0.4 }),
    snare("snare", "center", 0.8),
    snare("rim", "sidestick", 0.4),
    snare("snare-brush", "brush", 0.7),
    piece("hhc", 0.4, "Samples/hihat_14/tc", "cl", "oh"),
    piece("hho", 1.3, "Samples/hihat_14/open", "cl", "oh"),
    piece("hhc-brush", 0.5, "Samples/hihat_14/cl_brush", "cl", "oh"),
    piece("ride", 2.8, "Samples/ride_22/rd", "cl", "oh"),
    piece("ride-brush", 2.2, "Samples/ride_22/brush", "cl", "oh"),
    piece("crash", 3.2, "Samples/crash_17/cr", "cl", "oh"),
    piece("tomH", 1.2, "Samples/tom_14/center", "cl", "oh"),
    piece("tomL", 1.5, "Samples/tom_18/center", "cl", "oh"),
  ]
}

/** Swirly Drums (Karoryfer, CC0): una carpeta per peça; alguns amb dos micròfons al nom. */
function swirly() {
  const S = REPOS.swirly
  const one = (id, dur, folder) =>
    drum(`swirly-${id}`, "swirly", S, dur, () =>
      layered(S, { dir: `Samples/${folder}`, re: /_rr\d+\.wav$/, mics: (p) => [{ path: p, w: 1 }] }),
    )
  const pair = (id, dur, folder, a, b, wb = 0.6) =>
    drum(`swirly-${id}`, "swirly", S, dur, () =>
      layered(S, {
        dir: `Samples/${folder}`,
        re: new RegExp(`_${a}\\.wav$`),
        mics: (p) => [
          { path: p, w: 1 },
          { path: p.replace(`_${a}.wav`, `_${b}.wav`), w: wb },
        ],
      }),
    )
  return [
    one("kick", 0.8, "kick_buzz"),
    pair("snare", 0.8, "snare_main", "top", "btm", 0.4),
    pair("rim", 0.5, "snare_edge", "top", "btm", 0.4),
    one("hhc", 0.4, "hat_closed"),
    one("hho", 1.3, "hat_open"),
    one("ride", 2.8, "ride"),
    one("crash", 3.2, "crash"),
    one("tomH", 1.2, "tom_mhi"),
    one("tomL", 1.5, "tom_floor"),
    one("cowbell", 0.8, "cowbell"),
    one("bongoH", 0.6, "hbongo"),
    one("bongoL", 0.7, "lbongo"),
    one("djembe", 0.8, "djembe"),
    pair("cajon", 0.6, "cajon_kick", "front", "rear", 0.5),
  ]
}

/** Percussió de mà de la VCSL (Versilian Community Sample Library, CC0). */
function vcsl() {
  const V = REPOS.vcsl
  const I = "Idiophones/Struck Idiophones"
  const M = "Membranophones/Struck Membranophones"
  return [
    drum("vcsl-cajon-bass", "vcsl", V, 0.5, files(`${I}/Cajon`, [["Cajon_hit1_mp_rr1.wav", 0], ["Cajon_hit1_mp_rr2.wav", 0], ["Cajon_hit1_f_rr1.wav", 0.55], ["Cajon_hit1_f_rr2.wav", 0.55]])),
    drum("vcsl-cajon-slap", "vcsl", V, 0.45, files(`${I}/Cajon`, [["Cajon_hit3_mp_rr1.wav", 0], ["Cajon_hit3_mp_rr2.wav", 0], ["Cajon_hit3_f_rr1.wav", 0.55], ["Cajon_hit3_f_rr2.wav", 0.55]])),
    drum("vcsl-cajon-tap", "vcsl", V, 0.4, files(`${I}/Cajon`, [["Cajon_hit2_pp_rr1.wav", 0], ["Cajon_hit2_pp_rr2.wav", 0], ["Cajon_hit2_mp_rr1.wav", 0.5], ["Cajon_hit2_mp_rr2.wav", 0.5]])),
    drum("vcsl-clap", "vcsl", V, 0.5, files(`${I}/Claps`, [["Clap_rr1.wav", 0], ["Clap_rr2.wav", 0], ["Clap_rr3.wav", 0], ["Clap_rr4.wav", 0]])),
    drum("vcsl-cowbell", "vcsl", V, 0.8, files(`${I}/Cowbells`, [["Cowbell1_Normal_v2_rr1_Mid.wav", 0], ["Cowbell1_Normal_v3_rr1_Mid.wav", 0.6]])),
    drum("vcsl-conga", "vcsl", V, 0.7, files(`${M}/Conga`, [["Conga_HitN_v1_rr1_Sum.wav", 0], ["Conga_HitN_v1_rr2_Sum.wav", 0], ["Conga_HitN_v2_rr1_Sum.wav", 0.45], ["Conga_HitN_v2_rr2_Sum.wav", 0.45], ["Conga_HitN_v3_rr1_Sum.wav", 0.75]])),
    drum("vcsl-quinto", "vcsl", V, 0.6, files(`${M}/Conga`, [["Quinto_HitN_v1_rr1_Sum.wav", 0], ["Quinto_HitN_v1_rr2_Sum.wav", 0], ["Quinto_HitN_v2_rr1_Sum.wav", 0.45], ["Quinto_HitN_v3_rr1_Sum.wav", 0.75]])),
    drum("vcsl-bongoH", "vcsl", V, 0.5, files(`${M}/Bongos`, [["BongoH_Hit1_v1_rr1_Mid.wav", 0], ["BongoH_Hit1_v1_rr2_Mid.wav", 0], ["BongoH_Hit1_v2_rr1_Mid.wav", 0.45], ["BongoH_Hit1_v3_rr1_Mid.wav", 0.75]])),
    drum("vcsl-bongoL", "vcsl", V, 0.6, files(`${M}/Bongos`, [["BongoL_Hit1_v1_rr1_Mid.wav", 0], ["BongoL_Hit1_v1_rr2_Mid.wav", 0], ["BongoL_Hit1_v2_rr1_Mid.wav", 0.45], ["BongoL_Hit1_v3_rr1_Mid.wav", 0.75]])),
    drum("vcsl-tambourine", "vcsl", V, 0.6, files(`${I}/Tambourine 1`, [["Tamb1_Hit_v1_rr1_Mid.wav", 0], ["Tamb1_Hit_v2_rr1_Mid.wav", 0.55]])),
    drum("vcsl-tamb-shake", "vcsl", V, 0.5, files(`${I}/Tambourine 1`, [["Tamb1_Shake_rr1_Mid.wav", 0], ["Tamb1_Shake_rr2_Mid.wav", 0]])),
    drum("vcsl-shaker", "vcsl", V, 0.3, files(`${I}/Shaker, Small`, [["Mid_ShakerDouble_Down_rr1.wav", 0], ["Mid_ShakerDouble_Up_rr1.wav", 0], ["Mid_ShakerDouble_Down_rr2.wav", 0], ["Mid_ShakerDouble_Up_rr2.wav", 0]])),
    drum("vcsl-agogoH", "vcsl", V, 0.7, files(`${I}/Agogo Bells`, [["Agogo_High_v1_rr1_Mid.wav", 0], ["Agogo_High_v2_rr1_Mid.wav", 0.45], ["Agogo_High_v3_rr1_Mid.wav", 0.75]])),
    drum("vcsl-agogoL", "vcsl", V, 0.7, files(`${I}/Agogo Bells`, [["Agogo_Low_v1_rr1_Mid.wav", 0], ["Agogo_Low_v2_rr1_Mid.wav", 0.5]])),
    drum("vcsl-claves", "vcsl", V, 0.35, files(`${I}/Claves`, [["Claves1_Hit_v1_rr1_Mid.wav", 0], ["Claves1_Hit_v2_rr1_Mid.wav", 0.45], ["Claves1_Hit_v3_rr1_Mid.wav", 0.75]])),
    drum("vcsl-woodblock", "vcsl", V, 0.35, files(`${I}/Woodblock`, [["wood_click_pp_rr1.wav", 0], ["wood_click_pp_rr2.wav", 0], ["wood_click_f_rr1.wav", 0.5], ["wood_click_f_rr2.wav", 0.5]])),
    drum("vcsl-guiro", "vcsl", V, 0.5, files(`${I}/Guiro`, [["Guiro_Hit_rr1_Mid.wav", 0], ["Guiro_Hit_rr2_Mid.wav", 0]])),
  ]
}

const INSTRUMENTS = [piano(), bass(), steel(), electric("ord"), electric("stac"), kit(), ...rusty(), ...swirly(), ...vcsl()]

// ── Feina ──────────────────────────────────────────────────────────────────────

function ffmpeg(args) {
  return execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" })
}

async function download(repo, path) {
  const local = join(SRC, repo.name.replace("/", "_"), path)
  if (existsSync(local)) return local
  const url = `https://raw.githubusercontent.com/${repo.name}/${repo.branch}/${path.split("/").map(encodeURIComponent).join("/")}`
  const res = await fetch(url)
  if (!res.ok) return null
  mkdirSync(dirname(local), { recursive: true })
  writeFileSync(local, Buffer.from(await res.arrayBuffer()))
  return local
}

/** Pic en dB d'un fitxer (astats escriu a stderr; en float pot passar de 0 dB). */
function maxVolume(file) {
  const r = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", file, "-af", "astats=measure_overall=Peak_level:measure_perchannel=0", "-f", "null", "-"],
    { encoding: "utf8" },
  )
  const m = /Peak level dB:\s*(-?[\d.]+)/.exec(r.stderr ?? "")
  return m ? Number(m[1]) : 0
}

/** Fonamental (en semitons MIDI, amb decimals) per autocorrelació entre 0,15 i 0,65 s. */
function pitchOf(file) {
  const SR = 22050
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { maxBuffer: 1 << 28 })
  const x = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  const a = Math.floor(0.15 * SR)
  const seg = x.subarray(a, Math.min(a + Math.floor(0.5 * SR), x.length))
  const minLag = Math.floor(SR / 1500)
  const maxLag = Math.floor(SR / 25)
  const r = new Float64Array(maxLag + 2)
  let best = 0
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0
    for (let i = 0; i + lag < seg.length; i++) s += seg[i] * seg[i + lag]
    r[lag] = s / (seg.length - lag)
    best = Math.max(best, r[lag])
  }
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (r[lag] >= 0.85 * best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) return 69 + 12 * Math.log2(SR / lag / 440)
  }
  return NaN
}

/** Baixa i barreja les mostres d'un instrument a WAV mono (float). */
async function mixDown(def) {
  const work = join(SRC, "_work", def.dir)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  const done = []
  for (const it of await def.items()) {
    const inputs = []
    for (const inp of it.inputs) {
      const file = await download(def.repo, inp.path)
      if (file) inputs.push({ file, w: inp.w })
      else console.warn(`\n  falta ${inp.path}`)
    }
    if (inputs.length === 0) {
      console.warn(`  ${it.out}: cap entrada, se salta`)
      continue
    }
    const wav = join(work, it.out.replace(/\.mp3$/, ".wav"))
    const chains = inputs.map((x, i) => `[${i}:a]aformat=channel_layouts=mono,volume=${x.w}[a${i}]`)
    const mix = `${inputs.map((_, i) => `[a${i}]`).join("")}amix=inputs=${inputs.length}:normalize=0:duration=longest`
    const tail = `atrim=0:${it.dur},afade=t=out:st=${Math.max(it.dur - it.fade, 0)}:d=${it.fade},aresample=44100`
    ffmpeg([...inputs.flatMap((x) => ["-i", x.file]), "-filter_complex", `${chains.join(";")};${mix},${tail}[out]`, "-map", "[out]", "-c:a", "pcm_f32le", wav])
    if (it.root !== undefined) {
      const p = pitchOf(wav)
      if (!Number.isFinite(p) || Math.abs(p - it.root) > 0.6) console.warn(`\n  ${def.id}/${it.out}: arrel ${it.root}, mesurada ${p.toFixed(2)}`)
    }
    done.push({ ...it, wav })
    process.stdout.write(".")
  }
  process.stdout.write("\n")
  return done
}

/** MP3 + manifest amb un guany donat. */
function encode(def, done, gain) {
  const dir = join(OUT, def.dir)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  for (const d of done) {
    ffmpeg(["-i", d.wav, "-af", `volume=${gain}dB`, "-ac", "1", "-codec:a", "libmp3lame", "-b:a", BITRATE, join(dir, d.out)])
  }
  const manifest = { id: def.id, version: 1, gain: 1 }
  if (done.some((d) => d.piece)) {
    manifest.pieces = {}
    for (const d of done) (manifest.pieces[d.piece] ??= []).push({ file: d.out, vel: d.vel })
  } else {
    manifest.zones = done.map((d) => ({ root: d.root, file: d.out, vel: d.vel }))
  }
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n")
  console.log(`  ${done.length} mostres a public/audio/${def.dir}`)
}

const wanted = process.argv.slice(2)
const selected = INSTRUMENTS.filter((d) => wanted.length === 0 || wanted.some((w) => d.id === w || d.id.startsWith(w) || d.group === w))
// Es normalitza per grup (un kit sencer, o l'elèctrica amb les seves notes apagades)
const groups = new Map()
for (const def of selected) {
  const g = def.group ?? def.id
  if (!groups.has(g)) groups.set(g, [])
  groups.get(g).push(def)
}
for (const [g, defs] of groups) {
  console.log(`${g}:`)
  const mixed = []
  for (const def of defs) {
    process.stdout.write(`  ${def.id} `)
    mixed.push({ def, done: await mixDown(def) })
  }
  const peak = Math.max(...mixed.flatMap((m) => m.done.map((d) => maxVolume(d.wav))))
  const gain = PEAK_DB - peak
  console.log(`  pic ${peak} dB → guany ${gain.toFixed(1)} dB`)
  for (const m of mixed) encode(m.def, m.done, gain)
}
