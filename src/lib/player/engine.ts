/**
 * src/lib/player/engine.ts — Planificador de l'acompanyament sobre WebAudio.
 *
 * Cada 25 ms mira on és el rellotge de la reproducció (el vídeo o el propi AudioContext) i
 * programa a l'AudioContext les notes dels pròxims ~150 ms ("A tale of two clocks"). Si el
 * rellotge salta (l'usuari mou la posició, el vídeo s'atura a carregar), apaga el que hi havia
 * programat i torna a començar des de la posició nova. Les notes són a ms de l'àudio original:
 * la velocitat de reproducció les escurça.
 *
 * Una tira de canal per pista (guitarra, elèctrica, teclat, baix, bateria, clic):
 *   entrada → color de la pista (cos de l'acústica, amplificador de l'elèctrica, Leslie de
 *   l'orgue, passabaix del baix) → EQ de l'estil (5 bandes) → nivell (estil × mescla de l'usuari)
 *   → màster, i una mica a la sala (menys el baix i el clic).
 * La bateria té, a més, una subtira per fila (nivell i EQ de cada peça), i cada guitarra una per a
 * les notes apagades (palm mute, rasguejos curts, xoc): cada nota es filtra (sense aguts), s'apaga
 * amb la cua de l'estil i porta un cop de pua; la subtira va a la tira de la guitarra (cos o
 * amplificador) i a la sala. Els sons surten del
 * sampler (piano, baix, bateria gravada) o, si no hi és, de la síntesi (synth.ts); l'orgue són
 * oscil·ladors amb PeriodicWave (organ.ts).
 */

import { AmpChain, calibrateAmp } from "./amp"
import type { NoteEvent, Sound, Track } from "./arrange"
import { drumSound } from "./drumCatalog"
import { flatEq, isFlat, webAudioQ, type EqBand } from "./eq"
import { keyClick, Leslie, organWave } from "./organ"
import { SampleLibrary, sampleSetOf, type SampleSetId } from "./sampler"
import {
  AMP_PRESETS,
  DEFAULT_MUTE,
  isOrganTimbre,
  muteOf,
  organOf,
  type AmpSettings,
  type MuteSettings,
  type OrganSettings,
  type StyleDef,
  type TrackId,
} from "./styleModel"
import { SoundBank, roomImpulse, synthKeyOf } from "./synth"

export interface PlaybackClock {
  /** Posició actual, en ms de l'àudio original. */
  now(): number
  playing(): boolean
  rate(): number
}

export type MixLevels = Record<Track, number>

const TRACKS: Track[] = ["acoustic", "electric", "keys", "bass", "drums", "click"]
const TICK_MS = 25
const LOOKAHEAD_MS = 150
/** Diferència entre on hauria de ser el rellotge i on és que es considera un salt. */
const JUMP_MS = 180

/** Guany de cada pista a volum 1 (per equilibrar-les entre elles). */
const TRACK_GAIN: Record<Track, number> = { acoustic: 0.32, electric: 0.3, keys: 0.3, bass: 0.55, drums: 0.5, click: 0.45 }
/** Enviament de cada pista a la sala. */
const REVERB_SEND: Record<Track, number> = { acoustic: 1, electric: 0.7, keys: 1.4, bass: 0, drums: 0.6, click: 0 }
/** Constant de temps de l'apagada de cada so (s). */
const RELEASE: Partial<Record<Sound, number>> = {
  piano: 0.09,
  epiano: 0.07,
  pad: 0.3,
  organ: 0.015,
  bassSample: 0.04,
  steel: 0.08,
  pluckEl: 0.05,
}

interface Voice {
  src: AudioScheduledSourceNode
  gain: GainNode
  extra?: AudioScheduledSourceNode[]
}

type GuitarTrack = "acoustic" | "electric"
const GUITARS: GuitarTrack[] = ["acoustic", "electric"]
/** Enviament a la sala de la subtira de les notes apagades per unitat de `reverb`. */
const MUTE_REVERB = 0.45

/** Nota apagada d'una guitarra (va a la subtira del mute). */
function isMuted(ev: NoteEvent): boolean {
  return (ev.track === "acoustic" || ev.track === "electric") && (Boolean(ev.short) || ev.sound === "mute")
}

/** Cop de pua: 12 ms de soroll amb un passabanda a uns 2,5 kHz (un cop per context). */
const picks = new WeakMap<BaseAudioContext, AudioBuffer>()
function pickNoise(ctx: BaseAudioContext): AudioBuffer {
  let b = picks.get(ctx)
  if (!b) {
    const len = Math.floor(0.012 * ctx.sampleRate)
    b = ctx.createBuffer(1, len, ctx.sampleRate)
    const d = b.getChannelData(0)
    // Passabanda de 2n ordre (RBJ, Q ≈ 1,2) sobre soroll blanc
    const w = (2 * Math.PI * 2500) / ctx.sampleRate
    const alpha = Math.sin(w) / (2 * 1.2)
    const a0 = 1 + alpha
    const b0 = alpha / a0
    const b2 = -alpha / a0
    const a1 = (-2 * Math.cos(w)) / a0
    const a2 = (1 - alpha) / a0
    let x1 = 0
    let x2 = 0
    let y1 = 0
    let y2 = 0
    let seed = 987654
    let peak = 0
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const x = seed / 2147483648 - 1
      const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      d[i] = y * Math.exp(-i / (len / 5))
      peak = Math.max(peak, Math.abs(d[i]))
    }
    if (peak > 0) for (let i = 0; i < len; i++) d[i] /= peak
    picks.set(ctx, b)
  }
  return b
}

function lowerBound(events: NoteEvent[], t: number): number {
  let lo = 0
  let hi = events.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (events[mid].t < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

function hz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** Cinc biquads en sèrie amb els paràmetres d'un EQ (les bandes apagades no fan res). */
class EqChain {
  readonly input: BiquadFilterNode
  readonly output: BiquadFilterNode
  private bands: BiquadFilterNode[]

  constructor(private ctx: BaseAudioContext) {
    this.bands = flatEq().map((b) => {
      const f = ctx.createBiquadFilter()
      f.type = b.type
      return f
    })
    for (let i = 0; i + 1 < this.bands.length; i++) this.bands[i].connect(this.bands[i + 1])
    this.input = this.bands[0]
    this.output = this.bands[this.bands.length - 1]
    this.set(undefined)
  }

  set(eq: readonly EqBand[] | undefined) {
    const bands = eq && !isFlat(eq) ? eq : flatEq()
    const now = this.ctx.currentTime
    bands.forEach((b, i) => {
      const f = this.bands[i]
      if (b.type === "highpass") {
        f.frequency.setTargetAtTime(b.on ? b.f : 5, now, 0.02)
        f.Q.setTargetAtTime(b.on ? webAudioQ(b) : -3, now, 0.02)
      } else {
        f.frequency.setTargetAtTime(b.f, now, 0.02)
        f.Q.setTargetAtTime(b.q, now, 0.02)
        f.gain.setTargetAtTime(b.on ? b.g : 0, now, 0.02)
      }
    })
  }
}

interface Strip {
  input: GainNode
  eq: EqChain
  level: GainNode
}

export class AccompanimentEngine {
  readonly bank: SoundBank
  readonly samples: SampleLibrary
  private master: GainNode
  private reverb: ConvolverNode
  private strips: Record<Track, Strip>
  private lanes = new Map<string, Strip>()
  private levels: MixLevels = { acoustic: 1, electric: 1, keys: 1, bass: 1, drums: 1, click: 0 }
  private styleLevels: Record<Track, number> = { acoustic: 0, electric: 0, keys: 0, bass: 0, drums: 0, click: 1 }
  /** Prova de l'editor: pistes i files mudes (mut / solo). */
  private gates: Partial<Record<string, number>> = {}
  private laneLevels: Record<string, number> = {}
  private amp: AmpChain
  private ampSettings: AmpSettings = AMP_PRESETS.clean
  private leslie: Leslie
  private organ: OrganSettings | null = null
  /** Subtires de les notes apagades de cada guitarra. */
  private muteStrips: Record<GuitarTrack, Strip>
  private muteSends: Record<GuitarTrack, GainNode>
  private mutes: Record<GuitarTrack, MuteSettings> = { acoustic: DEFAULT_MUTE, electric: DEFAULT_MUTE }
  private bassLp: BiquadFilterNode
  /** Color de l'acústica: cos i aguts (la síntesi en necessita més que la gravada). */
  private body: BiquadFilterNode
  private air: BiquadFilterNode
  private events: NoteEvent[] = []
  private idx = 0
  private voices = new Set<Voice>()
  private timer: ReturnType<typeof setInterval> | null = null
  private clock: PlaybackClock | null = null
  private wasPlaying = false
  private lastNow = 0
  private lastWall = 0
  private needReindex = true
  /** En arrencar des d'una posició concreta (compte enrere), no es toca res d'abans. */
  private from: number | null = null

  constructor(readonly ctx: AudioContext) {
    this.bank = new SoundBank(ctx)
    this.samples = new SampleLibrary(ctx)

    // Cadena: tires → compressor suau → sortida; una mica de sala
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 3
    comp.attack.value = 0.005
    comp.release.value = 0.15
    comp.connect(ctx.destination)
    this.master = ctx.createGain()
    this.master.gain.value = 1
    this.master.connect(comp)

    this.reverb = ctx.createConvolver()
    this.reverb.buffer = roomImpulse(ctx)
    const wet = ctx.createGain()
    wet.gain.value = 0.18
    this.reverb.connect(wet).connect(this.master)

    const filter = (type: BiquadFilterType, freq: number, q = 0.71, gain = 0) => {
      const b = ctx.createBiquadFilter()
      b.type = type
      b.frequency.value = freq
      b.Q.value = q
      b.gain.value = gain
      return b
    }

    // Color de cada pista: de l'entrada fins a l'EQ
    this.amp = new AmpChain(ctx)
    this.leslie = new Leslie(ctx)
    this.bassLp = filter("lowpass", 2400)
    this.body = filter("peaking", 120, 1.2, 4)
    this.air = filter("highshelf", 5000, 0.71, -5)
    const color: Record<Track, (input: GainNode, eq: EqChain) => void> = {
      acoustic: (input, eq) => {
        // Guitarra: greus de caixa, menys estridència
        input.connect(this.body).connect(this.air).connect(eq.input)
      },
      electric: (input, eq) => {
        input.connect(this.amp.input)
        this.amp.output.connect(eq.input)
      },
      keys: (input, eq) => {
        input.connect(this.leslie.input)
        this.leslie.output.connect(filter("highpass", 60)).connect(eq.input)
      },
      bass: (input, eq) => {
        input.connect(this.bassLp).connect(eq.input)
      },
      drums: (input, eq) => {
        input.connect(eq.input)
      },
      click: (input, eq) => {
        input.connect(eq.input)
      },
    }
    const strip = (track: Track): Strip => {
      const s: Strip = { input: ctx.createGain(), eq: new EqChain(ctx), level: ctx.createGain() }
      s.level.gain.value = 0
      color[track](s.input, s.eq)
      s.eq.output.connect(s.level)
      s.level.connect(this.master)
      if (REVERB_SEND[track] > 0) {
        const send = ctx.createGain()
        send.gain.value = REVERB_SEND[track]
        s.level.connect(send).connect(this.reverb)
      }
      return s
    }
    this.strips = Object.fromEntries(TRACKS.map((t) => [t, strip(t)])) as Record<Track, Strip>
    const sends = {} as Record<GuitarTrack, GainNode>
    const muteStrip = (t: GuitarTrack): Strip => {
      const s: Strip = { input: ctx.createGain(), eq: new EqChain(ctx), level: ctx.createGain() }
      s.input.connect(s.eq.input)
      s.eq.output.connect(s.level)
      s.level.connect(this.strips[t].input)
      const send = ctx.createGain()
      send.gain.value = DEFAULT_MUTE.reverb * MUTE_REVERB
      s.level.connect(send).connect(this.reverb)
      sends[t] = send
      return s
    }
    this.muteStrips = { acoustic: muteStrip("acoustic"), electric: muteStrip("electric") }
    this.muteSends = sends
    this.amp.set(this.ampSettings)
    this.applyLevels()
  }

  /** Subtira d'una fila de la bateria (es crea el primer cop). */
  private lane(piece: string): Strip {
    let s = this.lanes.get(piece)
    if (!s) {
      s = { input: this.ctx.createGain(), eq: new EqChain(this.ctx), level: this.ctx.createGain() }
      s.input.connect(s.eq.input)
      s.eq.output.connect(s.level)
      s.level.connect(this.strips.drums.input)
      s.level.gain.value = this.laneGain(piece)
      this.lanes.set(piece, s)
    }
    return s
  }

  private muteGain(t: GuitarTrack): number {
    return this.mutes[t].level * (this.gates[`${t}.mute`] ?? 1)
  }

  private laneGain(piece: string): number {
    return (this.laneLevels[piece] ?? 1) * (this.gates[`drums.${piece}`] ?? 1)
  }

  /** Instruments de l'estil: nivells, EQ i colors de cada pista (sense refer el gràfic). */
  configure(style: StyleDef) {
    for (const t of ["acoustic", "electric", "keys", "bass", "drums"] as TrackId[]) {
      const def = style.tracks[t]
      this.styleLevels[t] = def?.level ?? 0
      this.strips[t].eq.set(def?.eq)
    }
    // Elèctrica: preset + retocs, i la compensació de volum calibrada quan arribi
    const el = style.tracks.electric
    const amp = el?.amp ?? AMP_PRESETS[el?.timbre ?? "clean"] ?? AMP_PRESETS.clean
    this.ampSettings = amp
    this.amp.set(amp)
    if (el && typeof OfflineAudioContext !== "undefined") {
      calibrateAmp(amp)
        .then((makeup) => {
          if (this.ampSettings === amp) this.amp.set(amp, makeup)
        })
        .catch(() => undefined)
    }
    const keys = style.tracks.keys
    this.organ = isOrganTimbre(keys?.timbre) ? organOf(keys) : null
    this.leslie.configure(this.organ)
    // Notes apagades de les guitarres
    const now = this.ctx.currentTime
    for (const t of GUITARS) {
      const m = muteOf(style.tracks[t])
      this.mutes[t] = m
      this.muteStrips[t].eq.set(m.eq)
      this.muteStrips[t].level.gain.setTargetAtTime(this.muteGain(t), now, 0.02)
      this.muteSends[t].gain.setTargetAtTime(m.reverb * MUTE_REVERB, now, 0.02)
    }
    // L'acústica gravada (acer) ja té el seu cos; la de niló és síntesi
    const nylon = style.tracks.acoustic?.timbre === "nylon"
    this.body.gain.value = nylon ? 4 : 1
    this.air.gain.value = nylon ? -5 : -1
    // El baix sintetitzat vol un passabaix més tancat que el gravat
    this.bassLp.frequency.value = style.tracks.bass?.timbre === "synth" ? 900 : 2400
    // Files de la bateria
    const pieces = style.tracks.drums?.pieces ?? {}
    this.laneLevels = {}
    for (const [lane, def] of Object.entries(pieces)) {
      if (def?.level !== undefined) this.laneLevels[lane] = def.level
    }
    for (const [lane, s] of this.lanes) {
      s.eq.set(pieces[lane]?.eq)
      s.level.gain.setTargetAtTime(this.laneGain(lane), this.ctx.currentTime, 0.02)
    }
    for (const [lane, def] of Object.entries(pieces)) if (def?.eq && !this.lanes.has(lane)) this.lane(lane).eq.set(def.eq)
    this.applyLevels()
  }

  /** Prova de l'editor: pistes (`acoustic`…) i files (`drums.kick`…) mudes (0) o no (1). */
  setGates(gates: Partial<Record<string, number>>) {
    this.gates = { ...gates }
    for (const [lane, s] of this.lanes) s.level.gain.setTargetAtTime(this.laneGain(lane), this.ctx.currentTime, 0.02)
    for (const t of GUITARS) this.muteStrips[t].level.gain.setTargetAtTime(this.muteGain(t), this.ctx.currentTime, 0.02)
    this.applyLevels()
  }

  setEvents(events: NoteEvent[]) {
    this.events = events
    this.prepare()
    this.stopAll()
    this.needReindex = true
  }

  /** Carrega els instruments amb mostres que fan servir les notes (no falla mai). Els que no
   *  carreguen es preparen sintetitzats. */
  async ensureSamples(sets: Iterable<SampleSetId>): Promise<void> {
    const ids = [...sets]
    if (ids.length === 0) return
    await this.samples.ensure(ids)
    this.prepare()
  }

  /** Calcula per endavant els sons sintetitzats de les notes (no els de mostres, si hi són o
   *  encara s'estan carregant). */
  private prepare(events: readonly NoteEvent[] = this.events) {
    const seen = new Set<string>()
    for (const ev of events) {
      const id = sampleSetOf(ev)
      if (id && !this.samples.failed(id)) continue
      const key = synthKeyOf(ev.sound, ev.midi, ev.vel, ev.bright, ev.sample)
      if (!key) continue
      const k = JSON.stringify(key)
      if (seen.has(k)) continue
      seen.add(k)
      this.bank.get(key)
    }
  }

  setLevels(levels: MixLevels) {
    this.levels = { ...levels }
    this.applyLevels()
  }

  private applyLevels() {
    const now = this.ctx.currentTime
    for (const track of TRACKS) {
      const v = (this.levels[track] ?? 0) * this.styleLevels[track] * TRACK_GAIN[track] * (this.gates[track] ?? 1)
      this.strips[track].level.gain.setTargetAtTime(v, now, 0.03)
    }
  }

  attach(clock: PlaybackClock | null) {
    this.clock = clock
    this.stopAll()
    this.needReindex = true
    this.wasPlaying = false
    if (clock && !this.timer) this.timer = setInterval(() => this.tick(), TICK_MS)
    if (!clock && this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** Es tornarà a començar a programar des de `from` (o des d'on sigui el rellotge). */
  resync(from: number | null = null) {
    this.stopAll()
    this.needReindex = true
    this.from = from
  }

  /** Compte enrere: `count` clics separats `intervalMs` (ms de l'àudio) a partir d'ara. Retorna quant dura, en s. */
  countIn(count: number, intervalMs: number, rate: number): number {
    const start = this.ctx.currentTime + 0.05
    const step = intervalMs / 1000 / rate
    for (let k = 0; k < count; k++) {
      const strong = k === 0
      this.play(
        { t: 0, track: "click", sound: strong ? "clickStrong" : "click", midi: 0, vel: strong ? 1 : 0.65, dur: 60, bright: false },
        start + k * step,
        1,
        0.5,
      )
    }
    return 0.05 + count * step
  }

  /** Toca unes notes ara mateix (escoltar una nota a l'editor), fora del rellotge. */
  async playNow(events: readonly NoteEvent[]) {
    if (events.length === 0) return
    const sets = new Set(events.map(sampleSetOf).filter((x): x is SampleSetId => Boolean(x)))
    if (sets.size) await this.samples.ensure(sets, 3000)
    this.prepare(events)
    const t0 = events[0].t
    const start = this.ctx.currentTime + 0.02
    for (const ev of events) this.play(ev, start + (ev.t - t0) / 1000, 1)
  }

  private tick() {
    const clock = this.clock
    if (!clock) return
    if (this.ctx.state !== "running") return
    if (!clock.playing()) {
      if (this.wasPlaying) this.stopAll()
      this.wasPlaying = false
      return
    }
    const now = clock.now()
    const rate = clock.rate()
    const wall = performance.now()
    const expected = this.lastNow + (wall - this.lastWall) * rate
    if (!this.wasPlaying || this.needReindex || Math.abs(now - expected) > JUMP_MS) {
      this.stopAll()
      this.idx = lowerBound(this.events, Math.max(now, this.from ?? -Infinity))
      this.needReindex = false
      this.from = null
    }
    this.wasPlaying = true
    this.lastNow = now
    this.lastWall = wall

    const ctxNow = this.ctx.currentTime
    const horizon = now + LOOKAHEAD_MS * rate
    while (this.idx < this.events.length && this.events[this.idx].t < horizon) {
      const ev = this.events[this.idx++]
      if ((this.levels[ev.track] ?? 0) <= 0 || this.styleLevels[ev.track] <= 0) continue
      const when = ctxNow + (ev.t - now) / rate / 1000
      if (when < ctxNow - 0.01) continue
      this.play(ev, Math.max(when, ctxNow), rate)
    }
  }

  private destination(ev: NoteEvent): AudioNode {
    if (ev.track === "drums" && ev.piece) return this.lane(ev.piece).input
    if (isMuted(ev)) return this.muteStrips[ev.track as GuitarTrack].input
    return this.strips[ev.track].input
  }

  /** Orgue: rodes (PeriodicWave), percussió i clic de tecla, amb els ajustos de l'estil. */
  private playOrgan(ev: NoteEvent, when: number, end: number, v: number, out: AudioNode) {
    const organ = this.organ ?? organOf(undefined)
    const ctx = this.ctx
    const gain = ctx.createGain()
    const osc = ctx.createOscillator()
    osc.setPeriodicWave(organWave(ctx, organ.drawbars))
    osc.frequency.value = hz(ev.midi) / 2
    const level = v * 0.32
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(level, when + 0.005)
    osc.connect(gain).connect(out)
    osc.start(when)
    const extra: AudioScheduledSourceNode[] = []
    if (organ.perc) {
      const p = ctx.createOscillator()
      p.frequency.value = hz(ev.midi) * (organ.perc === 2 ? 2 : 3)
      const pg = ctx.createGain()
      const tau = organ.percFast ? 0.15 : 0.45
      pg.gain.setValueAtTime(0, when)
      pg.gain.linearRampToValueAtTime(level * (organ.percSoft ? 0.45 : 0.9), when + 0.003)
      pg.gain.setTargetAtTime(0, when + 0.003, tau)
      p.connect(pg).connect(out)
      p.start(when)
      p.stop(when + tau * 7)
      extra.push(p)
    }
    if (organ.click > 0) {
      const click = ctx.createBufferSource()
      click.buffer = keyClick(ctx)
      const cg = ctx.createGain()
      cg.gain.value = level * organ.click
      click.connect(cg).connect(out)
      click.start(when)
      extra.push(click)
    }
    this.finish(osc, gain, level, end, RELEASE.organ ?? 0.015, Infinity, extra)
  }

  private play(ev: NoteEvent, when: number, rate: number, direct = 0) {
    let v = Math.pow(Math.min(Math.max(ev.vel, 0), 1.2), 1.4)
    if (direct > 0) v *= direct
    const end = when + ev.dur / 1000 / rate
    const release = RELEASE[ev.sound] ?? 0.02
    const out = direct > 0 ? this.master : this.destination(ev)

    if (ev.sound === "organ") {
      this.playOrgan(ev, when, end, v, out)
      return
    }
    const gain = this.ctx.createGain()
    const s = this.ctx.createBufferSource()
    const setId = sampleSetOf(ev)
    const sample = setId ? this.samples.voice(setId, ev.midi, ev.vel, ev.sound === "drum" ? drumPieceOf(ev) : undefined) : null
    let offset = 0
    if (sample) {
      s.buffer = sample.buffer
      s.playbackRate.value = sample.rate
      offset = sample.offset
      v *= sample.gain
    } else {
      const key = synthKeyOf(ev.sound, ev.midi, ev.vel, ev.bright, ev.sample)
      if (!key) return
      s.buffer = this.bank.get(key)
    }
    gain.gain.value = v
    const maxEnd = when + (s.buffer.duration - offset) / s.playbackRate.value
    if (ev.short && direct === 0 && isMuted(ev)) {
      this.playMuted(ev.track as GuitarTrack, s, gain, v, when, offset, maxEnd, out)
      return
    }
    s.connect(gain).connect(out)
    s.start(when, offset)
    this.finish(s, gain, v, end, release, maxEnd)
  }

  /** Nota apagada: sense aguts (el filtre es tanca de pressa), cua de l'estil i cop de pua. */
  private playMuted(
    t: GuitarTrack,
    s: AudioBufferSourceNode,
    gain: GainNode,
    v: number,
    when: number,
    offset: number,
    maxEnd: number,
    out: AudioNode,
  ) {
    const ctx = this.ctx
    const m = this.mutes[t]
    const lp = ctx.createBiquadFilter()
    lp.type = "lowpass"
    lp.Q.value = 0.6
    lp.frequency.setValueAtTime(Math.min(m.tone * 2.5, 18000), when)
    lp.frequency.setTargetAtTime(m.tone, when, 0.008)
    const decay = m.decay / 1000
    gain.gain.setValueAtTime(v, when)
    gain.gain.setTargetAtTime(0, when + 0.004, decay / 4)
    s.connect(lp).connect(gain).connect(out)
    s.start(when, offset)
    s.stop(Math.min(when + decay * 1.6 + 0.03, maxEnd))
    const extra: AudioScheduledSourceNode[] = []
    const nodes: AudioNode[] = [lp]
    if (m.attack > 0) {
      const p = ctx.createBufferSource()
      p.buffer = pickNoise(ctx)
      const pg = ctx.createGain()
      pg.gain.value = v * m.attack * 0.6
      p.connect(pg).connect(out)
      p.start(when)
      extra.push(p)
      nodes.push(p, pg)
    }
    const voice: Voice = { src: s, gain, extra }
    this.voices.add(voice)
    s.onended = () => {
      this.voices.delete(voice)
      s.disconnect()
      gain.disconnect()
      for (const n of nodes) n.disconnect()
    }
  }

  /** Apagada al final de la nota i neteja quan s'acaba. */
  private finish(
    src: AudioScheduledSourceNode,
    gain: GainNode,
    level: number,
    end: number,
    release: number,
    maxEnd: number,
    extra?: AudioScheduledSourceNode[],
  ) {
    gain.gain.setValueAtTime(level, end)
    gain.gain.setTargetAtTime(0, end, release)
    src.stop(Math.min(end + release * 6 + 0.05, maxEnd))
    const voice: Voice = { src, gain, extra }
    this.voices.add(voice)
    src.onended = () => {
      this.voices.delete(voice)
      src.disconnect()
      gain.disconnect()
    }
  }

  /** Apaga (amb una fosa curta) tot el que sona i el que hi ha programat. */
  stopAll() {
    const now = this.ctx.currentTime
    for (const v of this.voices) {
      try {
        v.gain.gain.cancelScheduledValues(now)
        v.gain.gain.setTargetAtTime(0, now, 0.012)
        v.src.stop(now + 0.06)
        for (const x of v.extra ?? []) x.stop(now + 0.06)
      } catch {
        // ja s'havia aturat
      }
    }
    this.voices.clear()
  }

  destroy() {
    this.attach(null)
    this.stopAll()
  }
}

/** Peça del manifest d'una nota de bateria (la del catàleg). */
function drumPieceOf(ev: NoteEvent): string | undefined {
  return drumSound(ev.sample)?.piece
}
