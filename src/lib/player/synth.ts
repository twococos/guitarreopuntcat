/**
 * src/lib/player/synth.ts — Sons sintetitzats de l'acompanyament.
 *
 * Guitarres i baix són Karplus-Strong (corda pinçada: soroll que circula per una línia de retard
 * amb un filtre que l'apaga), amb un passatot per afinar el retard fraccionari i un pinte de
 * posició de la pua. El piano elèctric és FM (parella portadora/moduladora 1:1 amb un índex que
 * decau, més una campana aguda); el pad, dues serres desafinades amb passabaix. La bateria i el
 * caixó d'aquí són el recurs quan no hi ha mostres (sampler.ts). Cada so es calcula un sol cop
 * (mostra a mostra, en JS) i es desa com a AudioBuffer.
 *
 * L'orgue no és aquí: és un OscillatorNode amb una PeriodicWave (engine.ts), perquè ha de sostenir.
 */

import type { Sound } from "./arrange"
import { drumSound, type SynthDrum } from "./drumCatalog"

function hz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** Generador pseudoaleatori amb llavor: el mateix so cada vegada. */
function noise(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0
    return a / 2147483648 - 1
  }
}

/** Biquad (RBJ) per filtrar buffers en temps de càlcul. */
function biquad(type: "lowpass" | "highpass" | "bandpass", sr: number, freq: number, q: number) {
  const w = (2 * Math.PI * freq) / sr
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  let b0: number, b1: number, b2: number
  if (type === "lowpass") {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = (1 - cos) / 2
  } else if (type === "highpass") {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = (1 + cos) / 2
  } else {
    b0 = alpha
    b1 = 0
    b2 = -alpha
  }
  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  return (x: number) => {
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    return y
  }
}

function fadeOut(out: Float32Array, sr: number, seconds: number) {
  const n = Math.min(Math.floor(seconds * sr), out.length)
  for (let i = 0; i < n; i++) out[out.length - 1 - i] *= i / n
}

function normalize(out: Float32Array, peak: number) {
  let m = 0
  for (let i = 0; i < out.length; i++) m = Math.max(m, Math.abs(out[i]))
  if (m > 0) for (let i = 0; i < out.length; i++) out[i] *= peak / m
}

// ── Cordes (Karplus-Strong) ───────────────────────────────────────────────────

interface PluckParams {
  /** 0 = pua brillant, 1 = dit molt suau (filtre de l'excitació). */
  softness: number
  /** Segons fins a -60 dB per a una corda de 82 Hz (les agudes s'apaguen abans). */
  t60: number
  /** Posició de la pua (fracció de corda): aprima els harmònics corresponents. */
  pickPos: number
  /** Durada màxima del so, en segons. */
  maxLen: number
}

/** Karplus-Strong ampliat. */
function renderPluck(sr: number, midi: number, p: PluckParams, seed: number): Float32Array {
  const f = hz(midi)
  const period = sr / f
  // Retard total = L (línia) + 0,5 (filtre de mitjana) + d (passatot)
  let L = Math.floor(period - 0.5)
  let d = period - 0.5 - L
  if (d < 0.1) {
    L -= 1
    d += 1
  }
  const C = (1 - d) / (1 + d)
  const t60 = p.t60 * Math.pow(82 / f, 0.35)
  const loopGain = Math.pow(10, -3 / (t60 * f))
  const len = Math.floor(Math.min(t60, p.maxLen) * sr)
  const out = new Float32Array(len)

  // Excitació: soroll filtrat (passabaix d'un pol) amb el pinte de la posició de la pua
  const rnd = noise(seed)
  const exc = new Float32Array(L)
  let lp = 0
  const a = 0.1 + 0.8 * p.softness
  for (let i = 0; i < L; i++) {
    lp = (1 - a) * rnd() + a * lp
    exc[i] = lp
  }
  const pick = Math.max(1, Math.round(L * p.pickPos))
  for (let i = L - 1; i >= pick; i--) exc[i] -= exc[i - pick]
  let peak = 0
  for (let i = 0; i < L; i++) peak = Math.max(peak, Math.abs(exc[i]))
  if (peak > 0) for (let i = 0; i < L; i++) exc[i] /= peak

  const buf = new Float32Array(L)
  buf.set(exc)
  let idx = 0
  let prev = 0 // per al filtre de mitjana
  let apX = 0 // passatot: entrada i sortida anteriors
  let apY = 0
  for (let n = 0; n < len; n++) {
    const x = buf[idx]
    const avg = 0.5 * (x + prev)
    prev = x
    const y = C * avg + apX - C * apY
    apX = avg
    apY = y
    buf[idx] = y * loopGain
    out[n] = x
    idx = idx + 1 === L ? 0 : idx + 1
  }
  fadeOut(out, sr, 0.03)
  // Atac de 2 ms: sense clic
  const attack = Math.floor(0.002 * sr)
  for (let i = 0; i < attack && i < len; i++) out[i] *= i / attack
  return out
}

const GUITAR_BRIGHT: PluckParams = { softness: 0.05, t60: 3.2, pickPos: 0.13, maxLen: 3 }
const GUITAR_SOFT: PluckParams = { softness: 0.45, t60: 3.6, pickPos: 0.2, maxLen: 3 }
/** Elèctrica: més brillant i més llarga (l'amplificador del motor l'enfosqueix i la satura). */
const ELECTRIC: PluckParams = { softness: 0.02, t60: 5, pickPos: 0.09, maxLen: 3.5 }
const ELECTRIC_SOFT: PluckParams = { softness: 0.35, t60: 2.5, pickPos: 0.15, maxLen: 2 }
const BASS: PluckParams = { softness: 0.8, t60: 2.4, pickPos: 0.25, maxLen: 2.2 }

/** Cop apagat de la mà sobre les cordes (chuck). */
function renderMute(sr: number): Float32Array {
  const len = Math.floor(0.09 * sr)
  const out = new Float32Array(len)
  const rnd = noise(5)
  let lp = 0
  for (let n = 0; n < len; n++) {
    const t = n / sr
    lp = 0.75 * lp + 0.25 * rnd()
    out[n] = (1.4 * lp + 0.5 * Math.sin(2 * Math.PI * 110 * t)) * Math.exp(-t / 0.018)
  }
  return out
}

// ── Teclats ───────────────────────────────────────────────────────────────────

interface FmParams {
  /** Índex de modulació inicial (suau / fort). */
  index: [number, number]
  /** Constant de temps de l'índex, s. */
  indexDecay: number
  /** Segons fins a -60 dB a C4 (els aguts s'apaguen abans). */
  t60: number
  /** Nivell de la campana aguda (ràtio 14). */
  bell: number
  len: number
}

/** Piano elèctric tipus Rhodes. */
const EPIANO: FmParams = { index: [0.9, 2.6], indexDecay: 0.35, t60: 3.2, bell: 0.12, len: 3.2 }
/** Piano de recurs (si les mostres no carreguen): més brillant i més sec. */
const FM_PIANO: FmParams = { index: [1.6, 3.6], indexDecay: 0.18, t60: 2.6, bell: 0.05, len: 3 }

function renderFm(sr: number, midi: number, hard: boolean, p: FmParams): Float32Array {
  const f = hz(midi)
  const len = Math.floor(p.len * sr)
  const out = new Float32Array(len)
  const t60 = p.t60 * Math.pow(261.6 / f, 0.4)
  const i0 = p.index[hard ? 1 : 0]
  const w = 2 * Math.PI * f
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const index = i0 * Math.exp(-t / p.indexDecay) + 0.15
    const mod = Math.sin(w * t)
    const body = Math.sin(w * t + index * mod)
    const bell = p.bell * (hard ? 1.6 : 1) * Math.sin(w * 14 * t + Math.sin(w * t)) * Math.exp(-t / 0.05)
    const env = Math.exp((-6.9 * t) / t60) * (t < 0.003 ? t / 0.003 : 1)
    out[n] = (body + bell) * env
  }
  fadeOut(out, sr, 0.05)
  normalize(out, hard ? 0.9 : 0.6)
  return out
}

/** Pad: dues serres desafinades ±7 cèntims, passabaix i atac lent. Sosté 5 s (el motor l'apaga). */
function renderPad(sr: number, midi: number): Float32Array {
  const f = hz(midi)
  const len = Math.floor(5 * sr)
  const out = new Float32Array(len)
  const f1 = f * Math.pow(2, 7 / 1200)
  const f2 = f * Math.pow(2, -7 / 1200)
  const lp = biquad("lowpass", sr, Math.min(1400, f * 5), 0.7)
  let p1 = 0, p2 = 0.37
  for (let n = 0; n < len; n++) {
    const t = n / sr
    p1 = (p1 + f1 / sr) % 1
    p2 = (p2 + f2 / sr) % 1
    const saw = (2 * p1 - 1) + (2 * p2 - 1)
    const env = Math.min(t / 0.35, 1)
    out[n] = lp(saw) * env
  }
  fadeOut(out, sr, 0.3)
  normalize(out, 0.5)
  return out
}

// ── Bateria i caixó (recurs sense mostres) ────────────────────────────────────

function renderKick(sr: number): Float32Array {
  const len = Math.floor(0.45 * sr)
  const out = new Float32Array(len)
  const rnd = noise(3)
  let phase = 0
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const f = 48 + 90 * Math.exp(-t / 0.03)
    phase += (2 * Math.PI * f) / sr
    const click = rnd() * Math.exp(-t / 0.002) * 0.3
    out[n] = Math.sin(phase) * Math.exp(-t / 0.14) + click
  }
  return out
}

function renderSnare(sr: number): Float32Array {
  const len = Math.floor(0.3 * sr)
  const out = new Float32Array(len)
  const rnd = noise(7)
  const bp = biquad("bandpass", sr, 3500, 0.6)
  const hp = biquad("highpass", sr, 1200, 0.7)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const body = Math.sin(2 * Math.PI * (185 + 40 * Math.exp(-t / 0.01)) * t) * Math.exp(-t / 0.05)
    const wires = hp(bp(rnd())) * Math.exp(-t / 0.09)
    out[n] = 0.6 * body + 1.6 * wires
  }
  normalize(out, 0.9)
  return out
}

function renderRim(sr: number): Float32Array {
  const len = Math.floor(0.08 * sr)
  const out = new Float32Array(len)
  const bp = biquad("bandpass", sr, 1700, 4)
  const rnd = noise(9)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    out[n] = (Math.sin(2 * Math.PI * 1750 * t) + 0.5 * bp(rnd())) * Math.exp(-t / 0.012)
  }
  normalize(out, 0.8)
  return out
}

/** Metàl·lic: sis quadrades inharmòniques (com les caixes de ritmes) filtrades per dalt. */
function renderMetal(sr: number, seconds: number, decay: number, center: number, seed: number): Float32Array {
  const len = Math.floor(seconds * sr)
  const out = new Float32Array(len)
  const freqs = [205.3, 304.4, 369.6, 522.7, 540, 800].map((x) => x * 1.7)
  const phases = freqs.map(() => 0)
  const bp = biquad("bandpass", sr, center, 0.8)
  const hp = biquad("highpass", sr, 6000, 0.7)
  const rnd = noise(seed)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    let x = 0
    for (let k = 0; k < freqs.length; k++) {
      phases[k] = (phases[k] + freqs[k] / sr) % 1
      x += phases[k] < 0.5 ? 1 : -1
    }
    const y = hp(bp(x / 6 + 0.4 * rnd()))
    out[n] = y * Math.exp(-t / decay) * (t < 0.001 ? t / 0.001 : 1)
  }
  fadeOut(out, sr, Math.min(0.05, seconds / 4))
  normalize(out, 0.7)
  return out
}

function renderTom(sr: number, f0: number): Float32Array {
  const len = Math.floor(0.5 * sr)
  const out = new Float32Array(len)
  let phase = 0
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const f = f0 * (1 + 0.5 * Math.exp(-t / 0.04))
    phase += (2 * Math.PI * f) / sr
    out[n] = Math.sin(phase) * Math.exp(-t / 0.2)
  }
  return out
}

function renderShaker(sr: number): Float32Array {
  const len = Math.floor(0.12 * sr)
  const out = new Float32Array(len)
  const rnd = noise(11)
  let lastN = 0
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const w = rnd()
    const hp = w - lastN
    lastN = w
    const env = t < 0.012 ? t / 0.012 : Math.exp(-(t - 0.012) / 0.03)
    out[n] = 0.5 * hp * env
  }
  return out
}

/** Caixó: cop greu (bombo), esclafit (caixa) i toc de dits (rim). */
function renderCajonBass(sr: number): Float32Array {
  const len = Math.floor(0.3 * sr)
  const out = new Float32Array(len)
  const rnd = noise(13)
  const lp = biquad("lowpass", sr, 400, 0.7)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    out[n] = (Math.sin(2 * Math.PI * 78 * t) + 0.4 * lp(rnd())) * Math.exp(-t / 0.08)
  }
  normalize(out, 0.9)
  return out
}

function renderCajonSlap(sr: number): Float32Array {
  const len = Math.floor(0.25 * sr)
  const out = new Float32Array(len)
  const rnd = noise(17)
  const bp = biquad("bandpass", sr, 2400, 0.9)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const body = Math.sin(2 * Math.PI * 210 * t) * Math.exp(-t / 0.035)
    out[n] = 0.5 * body + 1.4 * bp(rnd()) * Math.exp(-t / 0.05)
  }
  normalize(out, 0.85)
  return out
}

function renderClick(sr: number, freq: number): Float32Array {
  const len = Math.floor(0.06 * sr)
  const out = new Float32Array(len)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    out[n] = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t / 0.012)
  }
  return out
}

// ── Caixes de ritmes (808 i 909, sintetitzades) ──────────────────────────────

/** Bombo: sinusoide amb escombrat de to; l'808 és llarg i rodó, el 909 curt i amb clic. */
function renderMachineKick(sr: number, f0: number, f1: number, sweep: number, decay: number, click: number, drive: number): Float32Array {
  const len = Math.floor(Math.min(decay * 6, 1.6) * sr)
  const out = new Float32Array(len)
  const rnd = noise(41)
  const hp = biquad("highpass", sr, 1500, 0.7)
  let phase = 0
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const f = f0 + (f1 - f0) * Math.exp(-t / sweep)
    phase += (2 * Math.PI * f) / sr
    const body = Math.tanh(drive * Math.sin(phase)) / Math.tanh(drive)
    out[n] = body * Math.exp(-t / decay) + click * hp(rnd()) * Math.exp(-t / 0.004)
  }
  fadeOut(out, sr, 0.02)
  normalize(out, 0.95)
  return out
}

/** Caixa de màquina: dos tons (cos) + soroll filtrat (bordons). */
function renderMachineSnare(sr: number, tones: [number, number], tone: number, noiseAmt: number, noiseDecay: number, center: number): Float32Array {
  const len = Math.floor(0.35 * sr)
  const out = new Float32Array(len)
  const rnd = noise(43)
  const hp = biquad("highpass", sr, center, 0.8)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const body = (Math.sin(2 * Math.PI * tones[0] * t) + 0.6 * Math.sin(2 * Math.PI * tones[1] * t)) * Math.exp(-t / 0.045)
    out[n] = tone * body + noiseAmt * hp(rnd()) * Math.exp(-t / noiseDecay)
  }
  fadeOut(out, sr, 0.02)
  normalize(out, 0.9)
  return out
}

/** Picament de mans: tres esclafits de soroll molt seguits i una cua. */
function renderClap(sr: number, center: number, tail: number, seed: number): Float32Array {
  const len = Math.floor(0.4 * sr)
  const out = new Float32Array(len)
  const rnd = noise(seed)
  const bp = biquad("bandpass", sr, center, 1.6)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    let env = Math.exp(-t / tail) * 0.6
    for (const k of [0, 0.011, 0.022]) if (t >= k) env = Math.max(env, Math.exp(-(t - k) / 0.006))
    out[n] = bp(rnd()) * env
  }
  normalize(out, 0.85)
  return out
}

/** Cencerro de l'808: dues quadrades (540 i 800 Hz) per un passabanda. */
function renderCowbell(sr: number): Float32Array {
  const len = Math.floor(0.35 * sr)
  const out = new Float32Array(len)
  const bp = biquad("bandpass", sr, 2640, 1.5)
  let p1 = 0
  let p2 = 0
  for (let n = 0; n < len; n++) {
    const t = n / sr
    p1 = (p1 + 540 / sr) % 1
    p2 = (p2 + 800 / sr) % 1
    const x = (p1 < 0.5 ? 1 : -1) + (p2 < 0.5 ? 1 : -1)
    const env = t < 0.02 ? Math.exp(-t / 0.012) * 0.6 + 0.4 : 0.4 * Math.exp(-(t - 0.02) / 0.09)
    out[n] = bp(x) * env
  }
  normalize(out, 0.75)
  return out
}

/** Tom de màquina: sinusoide que baixa una mica de to. */
function renderMachineTom(sr: number, f0: number, decay: number): Float32Array {
  const len = Math.floor(decay * 5 * sr)
  const out = new Float32Array(len)
  let phase = 0
  for (let n = 0; n < len; n++) {
    const t = n / sr
    const f = f0 * (1 + 0.3 * Math.exp(-t / 0.05))
    phase += (2 * Math.PI * f) / sr
    out[n] = Math.sin(phase) * Math.exp(-t / decay)
  }
  fadeOut(out, sr, 0.02)
  normalize(out, 0.85)
  return out
}

/** Clàvia de màquina: un pic agut molt curt. */
function renderMachineRim(sr: number, f: number): Float32Array {
  const len = Math.floor(0.05 * sr)
  const out = new Float32Array(len)
  const hp = biquad("highpass", sr, 600, 0.7)
  for (let n = 0; n < len; n++) {
    const t = n / sr
    out[n] = hp(Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.43 * t)) * Math.exp(-t / 0.008)
  }
  normalize(out, 0.8)
  return out
}

function renderDrum(sr: number, d: SynthDrum): Float32Array {
  switch (d) {
    case "cajonBass": return renderCajonBass(sr)
    case "cajonSlap": return renderCajonSlap(sr)
    case "808kick": return renderMachineKick(sr, 50, 130, 0.035, 0.32, 0.15, 1.2)
    case "909kick": return renderMachineKick(sr, 52, 220, 0.012, 0.16, 0.6, 2.2)
    case "808snare": return renderMachineSnare(sr, [238, 476], 0.8, 0.9, 0.08, 2500)
    case "909snare": return renderMachineSnare(sr, [190, 340], 0.6, 1.4, 0.14, 1800)
    case "808clap": return renderClap(sr, 1100, 0.09, 45)
    case "909clap": return renderClap(sr, 1500, 0.12, 47)
    case "808hhc": return renderMetal(sr, 0.1, 0.018, 9000, 49)
    case "808hho": return renderMetal(sr, 0.6, 0.2, 9000, 51)
    case "909hhc": return renderMetal(sr, 0.12, 0.028, 11000, 53)
    case "909hho": return renderMetal(sr, 0.8, 0.28, 10000, 55)
    case "909ride": return renderMetal(sr, 1.8, 0.6, 6500, 57)
    case "909crash": return renderMetal(sr, 2.4, 0.8, 7500, 59)
    case "808cow": return renderCowbell(sr)
    case "808tomH": return renderMachineTom(sr, 200, 0.2)
    case "808tomL": return renderMachineTom(sr, 110, 0.3)
    case "909tomH": return renderMachineTom(sr, 240, 0.12)
    case "909tomL": return renderMachineTom(sr, 140, 0.18)
    case "808rim": return renderMachineRim(sr, 1700)
    case "909rim": return renderMachineRim(sr, 2200)
  }
  return renderAcousticSynth(sr, d)
}

/** Bateria sintetitzada «acústica» (l'antiga, el recurs de les mostres). */
function renderAcousticSynth(sr: number, piece: SynthDrum): Float32Array {
  switch (piece) {
    case "kick": return renderKick(sr)
    case "snare": return renderSnare(sr)
    case "rim": return renderRim(sr)
    case "hhc": return renderMetal(sr, 0.12, 0.025, 10000, 21)
    case "hho": return renderMetal(sr, 0.7, 0.22, 9000, 23)
    case "ride": return renderMetal(sr, 1.6, 0.5, 5500, 29)
    case "crash": return renderMetal(sr, 2.2, 0.7, 7000, 31)
    case "tomH": return renderTom(sr, 190)
    case "tomL": return renderTom(sr, 120)
    case "shaker": return renderShaker(sr)
    default: return renderKick(sr)
  }
}

/** Sons de buffer que fa aquest banc (l'orgue i les mostres van per altres camins). */
export type SynthKey =
  | { sound: "pluck" | "pluckEl"; midi: number; bright: boolean }
  | { sound: "bass" | "epiano" | "fmPiano" | "pad"; midi: number; hard?: boolean }
  | { sound: "mute" | "click" | "clickStrong" }
  | { sound: "drum"; synth: SynthDrum }

/** Banc de sons d'un AudioContext: cada so es calcula el primer cop que es demana. */
export class SoundBank {
  private cache = new Map<string, AudioBuffer>()

  constructor(private ctx: BaseAudioContext) {}

  private make(key: string, render: () => Float32Array): AudioBuffer {
    const hit = this.cache.get(key)
    if (hit) return hit
    const data = render()
    const buffer = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate)
    buffer.getChannelData(0).set(data)
    this.cache.set(key, buffer)
    return buffer
  }

  get(k: SynthKey): AudioBuffer {
    const sr = this.ctx.sampleRate
    switch (k.sound) {
      case "pluck":
        return this.make(`p${k.midi}${k.bright ? "b" : "s"}`, () =>
          renderPluck(sr, k.midi, k.bright ? GUITAR_BRIGHT : GUITAR_SOFT, k.midi * 31 + (k.bright ? 1 : 2)),
        )
      case "pluckEl":
        return this.make(`e${k.midi}${k.bright ? "b" : "s"}`, () =>
          renderPluck(sr, k.midi, k.bright ? ELECTRIC : ELECTRIC_SOFT, k.midi * 37 + (k.bright ? 3 : 4)),
        )
      case "bass":
        return this.make(`b${k.midi}`, () => renderPluck(sr, k.midi, BASS, k.midi * 17))
      case "epiano":
        return this.make(`ep${k.midi}${k.hard ? "h" : "s"}`, () => renderFm(sr, k.midi, Boolean(k.hard), EPIANO))
      case "fmPiano":
        return this.make(`fp${k.midi}${k.hard ? "h" : "s"}`, () => renderFm(sr, k.midi, Boolean(k.hard), FM_PIANO))
      case "pad":
        return this.make(`pad${k.midi}`, () => renderPad(sr, k.midi))
      case "mute":
        return this.make("mute", () => renderMute(sr))
      case "click":
        return this.make("click", () => renderClick(sr, 1100))
      case "clickStrong":
        return this.make("clickStrong", () => renderClick(sr, 1760))
      case "drum":
        return this.make(`d${k.synth}`, () => renderDrum(sr, k.synth))
    }
  }
}

/** Clau de síntesi d'una nota (null: l'orgue, que no és un buffer). `sound` com a NoteEvent. */
export function synthKeyOf(sound: Sound, midi: number, vel: number, bright: boolean, sample?: string): SynthKey | null {
  const hard = vel >= 0.6
  switch (sound) {
    case "pluck": case "pluckEl": return { sound, midi, bright }
    case "steel": return { sound: "pluck", midi, bright: true }
    case "bass": case "bassSample": return { sound: "bass", midi }
    case "epiano": return { sound: "epiano", midi, hard }
    case "piano": return { sound: "fmPiano", midi, hard }
    case "pad": return { sound: "pad", midi }
    case "organ": return null
    case "drum": return { sound: "drum", synth: drumSound(sample)?.synth ?? "kick" }
    case "mute": case "click": case "clickStrong": return { sound }
  }
}

/** Resposta d'impuls d'una sala petita (soroll estèreo que s'apaga), per a una mica de reverb. */
export function roomImpulse(ctx: BaseAudioContext, seconds = 1.1): AudioBuffer {
  const len = Math.floor(seconds * ctx.sampleRate)
  const buffer = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    const rnd = noise(ch + 101)
    let lp = 0
    for (let n = 0; n < len; n++) {
      const t = n / ctx.sampleRate
      lp = 0.55 * lp + 0.45 * rnd()
      data[n] = lp * Math.exp(-t / 0.28)
    }
  }
  return buffer
}

/** Corba de saturació (tanh) per a l'amplificador de l'elèctrica. `k` = 0 és gairebé lineal. */
export function driveCurve(k: number): Float32Array<ArrayBuffer> {
  const n = 1024
  const curve = new Float32Array(new ArrayBuffer(n * 4))
  const norm = Math.tanh(1 + k)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = Math.tanh(x * (1 + k)) / norm
  }
  return curve
}
