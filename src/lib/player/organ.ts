/**
 * src/lib/player/organ.ts — Orgue de rodes fòniques (tipus Hammond) i altaveu giratori (Leslie).
 * Només navegador.
 *
 * L'ona de cada preset es fa amb una PeriodicWave a partir dels nou tirants (16', 5⅓', 8', 4',
 * 2⅔', 2', 1⅗', 1⅓', 1'), amb la fonamental a 16' (una octava sota la nota). Cada tirant puja o
 * baixa 3 dB per pas (0–8). La percussió és una sinusoide de la 2a o la 3a harmònica que s'apaga
 * de pressa; el clic de tecla, un esclafit de soroll curt.
 *
 * El Leslie és un efecte de la pista: la banda aguda (botzina) i la greu (tambor) passen per un
 * retard modulat (Doppler) i un guany modulat (tremolo), cadascuna amb la seva velocitat; el canvi
 * de velocitat té inèrcia, com el de debò.
 */

import type { OrganSettings } from "./styleModel"

/** Harmònic (respecte de 16') de cada tirant. */
const DRAWBAR_HARMONIC = [1, 3, 2, 4, 6, 8, 10, 12, 16]

export { ORGAN_PRESETS, organOf } from "./styleModel"
export type { OrganSettings } from "./styleModel"

const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>()

/** Ona d'uns tirants (cache per context). */
export function organWave(ctx: BaseAudioContext, drawbars: readonly number[]): PeriodicWave {
  let byCtx = waves.get(ctx)
  if (!byCtx) {
    byCtx = new Map()
    waves.set(ctx, byCtx)
  }
  const key = drawbars.join("")
  let w = byCtx.get(key)
  if (!w) {
    const n = 17
    const real = new Float32Array(n)
    const imag = new Float32Array(n)
    drawbars.forEach((v, i) => {
      if (v > 0) imag[DRAWBAR_HARMONIC[i]] += Math.pow(10, ((v - 8) * 3) / 20)
    })
    w = ctx.createPeriodicWave(real, imag)
    byCtx.set(key, w)
  }
  return w
}

/** Clic de tecla: 6 ms de soroll amb un passabanda (es calcula un cop per context). */
const clicks = new WeakMap<BaseAudioContext, AudioBuffer>()
export function keyClick(ctx: BaseAudioContext): AudioBuffer {
  let b = clicks.get(ctx)
  if (!b) {
    const len = Math.floor(0.008 * ctx.sampleRate)
    b = ctx.createBuffer(1, len, ctx.sampleRate)
    const d = b.getChannelData(0)
    let s = 12345
    let lp = 0
    for (let i = 0; i < len; i++) {
      s = (s * 1664525 + 1013904223) >>> 0
      lp = 0.6 * lp + 0.4 * (s / 2147483648 - 1)
      d[i] = lp * Math.exp(-i / (len / 4))
    }
    clicks.set(ctx, b)
  }
  return b
}

/** El rotor greu gira una mica més lent que la botzina. */
const DRUM_RATIO = 0.85
/** Aturat: tan lent que no es mou (un oscil·lador no accepta 0 amb rampa exponencial). */
const STOPPED = 0.001

interface Rotor {
  lfo: OscillatorNode
  depth: GainNode
  am: GainNode
  base: GainNode
  out: GainNode
}

export class Leslie {
  readonly input: GainNode
  readonly output: GainNode
  private drive: WaveShaperNode
  private dry: GainNode
  private wet: GainNode
  private horn: Rotor
  private drum: Rotor
  private lastDrive = -1

  constructor(readonly ctx: BaseAudioContext) {
    this.input = ctx.createGain()
    this.output = ctx.createGain()
    this.drive = ctx.createWaveShaper()
    this.drive.oversample = "2x"
    this.dry = ctx.createGain()
    this.wet = ctx.createGain()
    this.wet.gain.value = 0
    this.input.connect(this.dry).connect(this.output)
    this.input.connect(this.drive)

    const rotor = (split: BiquadFilterType, freq: number, delay: number, phase: number): Rotor => {
      const filter = ctx.createBiquadFilter()
      filter.type = split
      filter.frequency.value = freq
      const d = ctx.createDelay(0.02)
      d.delayTime.value = delay
      // Tremolo: guany = base + am·lfo
      const base = ctx.createGain()
      const lfo = ctx.createOscillator()
      const depth = ctx.createGain()
      const am = ctx.createGain()
      const out = ctx.createGain()
      lfo.connect(depth).connect(d.delayTime)
      lfo.connect(am).connect(base.gain)
      lfo.start(ctx.currentTime + phase)
      this.drive.connect(filter).connect(d).connect(base).connect(out).connect(this.wet)
      return { lfo, depth, am, base, out }
    }
    this.horn = rotor("highpass", 800, 0.004, 0)
    this.drum = rotor("lowpass", 800, 0.006, 0.11)
    this.wet.connect(this.output)
    this.setDrive(0)
  }

  private setDrive(amount: number) {
    if (Math.abs(amount - this.lastDrive) < 0.005) return
    this.lastDrive = amount
    const n = 1024
    const curve = new Float32Array(new ArrayBuffer(n * 4))
    const k = 0.5 + amount * 6
    const norm = Math.tanh(k)
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1
      curve[i] = Math.tanh(k * x) / norm
    }
    this.drive.curve = curve
  }

  /** Actiu (orgue, amb els seus ajustos) o no (els altres teclats passen nets). */
  configure(organ: OrganSettings | null) {
    const now = this.ctx.currentTime
    this.dry.gain.setTargetAtTime(organ ? 0 : 1, now, 0.02)
    this.wet.gain.setTargetAtTime(organ ? 1 : 0, now, 0.02)
    if (!organ) return
    const l = organ.leslie
    this.setDrive(organ.drive)
    const speed = l.mode === "stop" ? STOPPED : l.mode === "fast" ? l.fast : l.slow
    // Inèrcia: la botzina arriba abans que el tambor
    this.horn.lfo.frequency.setTargetAtTime(speed, now, l.accel)
    this.drum.lfo.frequency.setTargetAtTime(Math.max(speed * DRUM_RATIO, STOPPED), now, l.accel * 3)
    // Aturat: sense modulació (el rotor queda quiet en una posició neutra)
    const on = l.mode === "stop" ? 0 : 1
    const set = (r: Rotor, depth: number, am: number, mix: number) => {
      r.depth.gain.setTargetAtTime(depth * on, now, 0.05)
      r.am.gain.setTargetAtTime(am * on, now, 0.05)
      r.base.gain.setTargetAtTime(1 - am * on, now, 0.05)
      r.out.gain.setTargetAtTime(mix, now, 0.05)
    }
    // Equilibri: −1 només el tambor, +1 només la botzina (a 0, tots dos a 1)
    const hornMix = Math.min(1, 1 + l.balance)
    const drumMix = Math.min(1, 1 - l.balance)
    set(this.horn, 0.0024 * l.depth, 0.7 * l.tremolo, hornMix)
    set(this.drum, 0.0012 * l.depth, 0.36 * l.tremolo, drumMix)
  }
}
