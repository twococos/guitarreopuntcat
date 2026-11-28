/**
 * src/lib/player/amp.ts — Amplificador de la guitarra elèctrica (WebAudio, només navegador).
 *
 * Cadena: preamplificador → passaalt (més tancat com més guany: els greus no s'emboliquen) →
 * saturació 1 (asimètrica, com una vàlvula) → pila de to (greus, mitjos, aguts) → saturació 2
 * (només amb molt de guany) → caixa (filtres: ressonància greu, forat de mitjos, presència i
 * caiguda dels aguts, com un altaveu de 12") → compensació → nivell.
 *
 * Compensació de volum: cada configuració es renderitza un cop amb un acord de prova en un
 * OfflineAudioContext i se'n mesura el RMS, de manera que tots els presets (de net a metal)
 * sonin igual de forts. Mentre no s'ha calibrat, s'aplica una estimació.
 */

import type { AmpSettings } from "./styleModel"
import { SoundBank } from "./synth"

/** Corba de saturació asimètrica (tanh amb biaix), normalitzada a ±1. */
function shaperCurve(drive: number, bias: number): Float32Array<ArrayBuffer> {
  const n = 2048
  const curve = new Float32Array(new ArrayBuffer(n * 4))
  const k = Math.max(drive, 0.01)
  const off = Math.tanh(bias)
  let peak = 0
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    curve[i] = Math.tanh(k * x + bias) - off
    peak = Math.max(peak, Math.abs(curve[i]))
  }
  for (let i = 0; i < n; i++) curve[i] /= peak
  return curve
}

/** Guany de la primera i la segona etapa segons el «gain» (0–1). */
function stages(gain: number): { k1: number; k2: number } {
  return { k1: 0.6 + 45 * Math.pow(gain, 1.6), k2: gain > 0.55 ? 1 + 40 * Math.pow((gain - 0.55) / 0.45, 1.5) : 0 }
}

/** Estimació de la compensació (abans de calibrar). */
function guessMakeup(gain: number): number {
  return 1 / (1 + 2.2 * Math.pow(gain, 0.7))
}

export class AmpChain {
  readonly input: GainNode
  readonly output: GainNode
  private hp: BiquadFilterNode
  private sh1: WaveShaperNode
  private bass: BiquadFilterNode
  private mid: BiquadFilterNode
  private treble: BiquadFilterNode
  private sh2: WaveShaperNode
  private stage2: GainNode
  private bypass2: GainNode
  private makeup: GainNode
  private key = ""

  constructor(readonly ctx: BaseAudioContext) {
    const f = (type: BiquadFilterType, freq: number, q = 0.71, gain = 0) => {
      const b = ctx.createBiquadFilter()
      b.type = type
      b.frequency.value = freq
      b.Q.value = q
      b.gain.value = gain
      return b
    }
    this.input = ctx.createGain()
    this.hp = f("highpass", 90)
    this.sh1 = ctx.createWaveShaper()
    this.sh1.oversample = "4x"
    this.bass = f("lowshelf", 180)
    this.mid = f("peaking", 650, 0.8)
    this.treble = f("highshelf", 2600)
    this.sh2 = ctx.createWaveShaper()
    this.sh2.oversample = "4x"
    this.stage2 = ctx.createGain()
    this.bypass2 = ctx.createGain()
    const sum = ctx.createGain()
    // Caixa
    const cabHp = f("highpass", 75, 0.8)
    const cabLow = f("peaking", 115, 1.1, 3)
    const cabScoop = f("peaking", 420, 1, -3.5)
    const cabPres = f("peaking", 2400, 1.2, 4)
    const cabLp1 = f("lowpass", 5200, 0.9)
    const cabLp2 = f("lowpass", 7500, 0.6)
    this.makeup = ctx.createGain()
    this.output = ctx.createGain()

    this.input.connect(this.hp).connect(this.sh1).connect(this.bass).connect(this.mid).connect(this.treble)
    this.treble.connect(this.stage2).connect(this.sh2).connect(sum)
    this.treble.connect(this.bypass2).connect(sum)
    sum.connect(cabHp).connect(cabLow).connect(cabScoop).connect(cabPres).connect(cabLp1).connect(cabLp2)
    cabLp2.connect(this.makeup).connect(this.output)
  }

  /** Aplica uns ajustos (sense refer el gràfic). `makeup`: compensació calibrada, si es té. */
  set(s: AmpSettings, makeup?: number) {
    const key = JSON.stringify(s)
    const now = this.ctx.currentTime
    if (key !== this.key) {
      this.key = key
      const { k1, k2 } = stages(s.gain)
      this.sh1.curve = shaperCurve(k1, 0.25)
      this.sh2.curve = shaperCurve(Math.max(k2, 0.01), -0.15)
      this.stage2.gain.value = k2 > 0 ? 1 : 0
      this.bypass2.gain.value = k2 > 0 ? 0 : 1
      this.hp.frequency.value = 80 + 220 * s.gain
      this.bass.gain.value = s.bass * 10
      this.mid.gain.value = s.mid * 10
      this.treble.gain.value = s.treble * 10
    }
    this.makeup.gain.setTargetAtTime(makeup ?? guessMakeup(s.gain), now, 0.05)
    this.output.gain.setTargetAtTime(s.level, now, 0.03)
  }
}

// ── Calibració del volum ─────────────────────────────────────────────────────

const calibrated = new Map<string, Promise<number>>()
/** RMS de referència: el de l'acord de prova sense amplificador. */
let reference: Promise<number> | null = null

const TEST_CHORD = [40, 47, 52, 56, 59, 64]
const SR = 22050

async function renderTest(settings: AmpSettings | null): Promise<number> {
  const len = Math.floor(1.2 * SR)
  const ctx = new OfflineAudioContext(1, len, SR)
  const bank = new SoundBank(ctx)
  let dest: AudioNode = ctx.destination
  if (settings) {
    const amp = new AmpChain(ctx)
    amp.set({ ...settings, level: 1 }, 1)
    amp.output.connect(ctx.destination)
    dest = amp.input
  }
  TEST_CHORD.forEach((midi, k) => {
    const src = ctx.createBufferSource()
    src.buffer = bank.get({ sound: "pluckEl", midi, bright: true })
    const g = ctx.createGain()
    g.gain.value = 0.45
    src.connect(g).connect(dest)
    src.start(0.01 + k * 0.01)
  })
  const out = await ctx.startRendering()
  const data = out.getChannelData(0)
  let sum = 0
  // Fora els primers 30 ms (l'atac) i la cua: el cos de l'acord
  const a = Math.floor(0.03 * SR)
  const b = Math.floor(0.9 * SR)
  for (let i = a; i < b; i++) sum += data[i] * data[i]
  return Math.sqrt(sum / (b - a))
}

/** Compensació de volum d'uns ajustos (amb cache). Rebutja si el navegador no pot renderitzar. */
export function calibrateAmp(s: AmpSettings): Promise<number> {
  const key = JSON.stringify({ ...s, level: 1 })
  let p = calibrated.get(key)
  if (!p) {
    reference ??= renderTest(null)
    p = Promise.all([reference, renderTest(s)]).then(([ref, rms]) => (rms > 1e-6 ? Math.min(ref / rms, 4) : 1))
    p.catch(() => calibrated.delete(key))
    calibrated.set(key, p)
  }
  return p
}
