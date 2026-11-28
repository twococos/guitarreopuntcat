/**
 * src/lib/player/controller.ts — Controlador del reproductor (només navegador).
 *
 * Lliga les peces: carrega l'anàlisi i la sincronització, construeix la cronologia, tria l'estil,
 * fa l'arranjament i el passa al motor (carregant abans les mostres dels instruments de l'estil),
 * i porta el rellotge del mode actiu:
 *  - "video": el vídeo de YouTube marca el temps i és l'únic que sona (la lletra el segueix).
 *  - "solo":  l'AudioContext marca el temps; l'acompanyament sona en el to que es veu (+ celleta).
 * La UI (store de React) rep els canvis d'estat per `onChange` i llegeix la posició amb `now()`.
 * Es carrega amb import() dinàmic el primer cop que l'usuari prem play.
 */

import type { AnalysisCompact } from "../schemas/transcriber"
import type { SyncResult } from "../transcriber/sync"
import { parse } from "../editor/model"
import { getSectionType } from "../editor/sections"
import { arrange, type Groove } from "./arrange"
import { builtinStyles } from "./builtinStyles"
import { arrangeContent, type QuickArrangement } from "../arrangement/apply"
import { buildPlaybackPlan, virtualizeTimeline, type PlaybackPlan } from "../arrangement/plan"
import { AudioClock, PlanClock, YouTubeClock, type MediaClock } from "./clocks"
import { AccompanimentEngine } from "./engine"
import { DEFAULT_MIX, type Mix, type PlayerMode } from "./options"
import { sampleSetsOf } from "./sampler"
import { activeTracks, patternForSlot, type StyleDef, type TrackId } from "./styleModel"
import { defaultStyle, effectiveStyle } from "./styles"
import { barStartAt, buildTimeline, type Timeline } from "./timeline"
import { YT_EMBED_ERRORS, YT_STATE, createYouTubePlayer, type YTPlayer } from "./youtube"

export type { Mix, PlayerMode }
export type StyleSource = "fixed" | "detected" | "default" | "user"

/** El que la UI necessita de cada estil (el selector i la mescla). */
export interface StyleSummary {
  id: string
  name: string
  tracks: TrackId[]
  /** Amagat del públic (només el veu l'admin, per provar-lo). */
  hidden?: boolean
}


export interface ControllerState {
  status: "loading" | "ready" | "error"
  error: "load" | "video" | null
  mode: PlayerMode
  playing: boolean
  /** El vídeo es pot fer servir (hi és i es deixa incrustar). */
  videoOk: boolean
  style: string
  styleSource: StyleSource
  detected: { style: string; confidence: number } | null
  /** Estils disponibles (base + els creats a l'admin). */
  styles: StyleSummary[]
  /** Pistes que fa sonar l'estil actual. */
  tracks: TrackId[]
  /** S'estan baixant les mostres dels instruments de l'estil. */
  soundsLoading: boolean
  rate: number
  timeline: Timeline | null
  /** Arranjament ràpid: seccions sense sincronitzar (no sonen). */
  unsynced: number
}

export interface ControllerOptions {
  songId: number
  youtubeId: string | null
  capo: number
  /** Content de la cançó (per als noms de les seccions: estrofa, tornada…). */
  content: string
  /** Estil fixat per l'admin (`songs.rhythm`). */
  fixedStyle: string | null
  /** Estil triat a la URL (`?estil=`, p. ex. des de l'editor d'estils). */
  userStyle?: string | null
  /** Arranjament ràpid (§22): el content original i la recepta. La cronologia passa a ser la del
   *  content arranjat (temps virtual) i, en mode vídeo, el rellotge fa els salts. */
  arrangement?: { content: string; qa: QuickArrangement } | null
  onChange: (patch: Partial<ControllerState>) => void
}

interface AnalysisResponse {
  analysis: AnalysisCompact & { rhythm?: { style?: string; confidence?: number; groove?: Groove } }
  sync: SyncResult
}

export class PlayerController {
  private ctx: AudioContext
  private engine: AccompanimentEngine
  private timeline: Timeline | null = null
  private groove: Groove | null = null
  private styles = new Map<string, StyleDef>()
  private style = "pop"
  /** Content al qual apunten les seccions de la cronologia (l'arranjat, si n'hi ha). */
  private sectionContent = ""
  /** Mostres de l'estil actual: es resol quan han carregat (o han fallat). */
  private soundsReady: Promise<void> = Promise.resolve()
  private soundsLoaded = true
  /** Play premut mentre es carreguen: arrencarà quan acabin. */
  private waitingSounds = false
  private mode: PlayerMode
  private clock: MediaClock | null = null
  private ytClock: YouTubeClock | null = null
  /** Arranjament ràpid: pla de segments i el rellotge de vídeo que hi salta. */
  private plan: PlaybackPlan | null = null
  private planClock: PlanClock | null = null
  private yt: YTPlayer | null = null
  private videoEl: HTMLElement | null = null
  private semitones = 0
  private mix: Mix = { ...DEFAULT_MIX }
  private rate: Record<PlayerMode, number> = { video: 1, solo: 1 }
  private destroyed = false
  /** Posició on ha de començar el vídeo quan estigui a punt. */
  private pendingPos: number | null = null
  /** Amb la pestanya amagada els temporitzadors van a batzegades: l'acompanyament no pot sonar. */
  private onVisibility = () => {
    if (document.hidden && this.mode === "solo" && this.isPlaying()) this.pause()
  }

  /** `ctx`: creat dins el clic de l'usuari (audioUnlock.ts); si no, Safari no deixa sonar res. */
  constructor(
    private opts: ControllerOptions,
    ctx: AudioContext,
  ) {
    this.ctx = ctx
    this.engine = new AccompanimentEngine(this.ctx)
    this.mode = opts.youtubeId ? "video" : "solo"
    document.addEventListener("visibilitychange", this.onVisibility)
  }

  // ── Càrrega ────────────────────────────────────────────────────────────────

  async load(): Promise<void> {
    this.opts.onChange({ status: "loading", mode: this.mode, videoOk: Boolean(this.opts.youtubeId) })
    let data: AnalysisResponse
    const stylesP = loadStyles()
    try {
      const res = await fetch(`/api/songs/${this.opts.songId}/analysis?sync=1`)
      if (!res.ok) throw new Error(String(res.status))
      data = (await res.json()) as AnalysisResponse
    } catch {
      if (!this.destroyed) this.opts.onChange({ status: "error", error: "load" })
      return
    }
    const loaded = await stylesP
    for (const st of loaded.styles) this.styles.set(st.id, st)
    const hidden = new Set(loaded.hidden)
    if (this.destroyed) return
    let tl = buildTimeline(data.analysis, data.sync)
    this.sectionContent = this.opts.content
    const arr = this.opts.arrangement
    if (arr) {
      const arranged = arrangeContent(arr.content, arr.qa)
      this.sectionContent = arranged.content
      const plan = buildPlaybackPlan(tl, arranged)
      if (plan.segments.length) {
        this.plan = plan
        tl = virtualizeTimeline(tl, plan, arranged)
      }
    }
    this.timeline = tl
    const rhythm = data.analysis.rhythm
    this.groove = rhythm?.groove ?? null
    const known = (id: string) => this.styles.has(id)
    const detected = rhythm?.style && known(rhythm.style) ? { style: rhythm.style, confidence: rhythm.confidence ?? 0 } : null
    const eff = effectiveStyle(this.opts.fixedStyle, detected?.style, defaultStyle(tl.pulsesPerBar, tl.compound, tl.bpm), known)
    const user = this.opts.userStyle && known(this.opts.userStyle) ? this.opts.userStyle : null
    this.style = user ?? eff.id
    if (this.mode === "solo") this.rearrange()
    // A punt amb les dades: el vídeo pot trigar (i l'usuari ja pot passar a "només acompanyament")
    this.opts.onChange({
      timeline: tl,
      style: this.style,
      styleSource: user ? "user" : eff.source,
      detected,
      styles: [...this.styles.values()].map((st) => ({
        id: st.id,
        name: st.name,
        tracks: activeTracks(st),
        ...(hidden.has(st.id) ? { hidden: true } : {}),
      })),
      tracks: this.currentTracks(),
      status: "ready",
      unsynced: this.plan?.unsynced.length ?? 0,
    })
    // En mode vídeo, el rellotge arriba quan el vídeo és a punt (setVideoElement / startVideo)
    if (this.mode === "video") await this.startVideo()
    else this.useSolo()
  }

  /** Element on es munta el vídeo (el registra la UI quan el panell és a la pàgina). */
  async setVideoElement(el: HTMLElement | null) {
    this.videoEl = el
    if (el && this.timeline && this.mode === "video" && !this.yt) await this.startVideo()
  }

  private async startVideo() {
    if (!this.opts.youtubeId || !this.videoEl || this.yt) return
    try {
      const player = await createYouTubePlayer(this.videoEl, this.opts.youtubeId, {
        onStateChange: (s) => this.onVideoState(s),
        onError: (code) => this.onVideoError(code),
        onRateChange: (r) => {
          this.ytClock?.setSpeed(r)
          this.opts.onChange({ rate: r })
        },
      })
      if (this.destroyed) {
        player.destroy()
        return
      }
      this.yt = player
      this.ytClock = new YouTubeClock(player)
      if (this.plan) {
        this.planClock = new PlanClock(this.ytClock, this.plan, () => this.opts.onChange({ playing: false }))
      }
      if (this.mode === "video") {
        this.clock = this.videoClock()
        this.applyMode()
        if (this.pendingPos !== null) this.clock.seek(this.pendingPos)
        this.pendingPos = null
        // Primer play: si el navegador no deixa arrencar el vídeo sol, l'usuari el prem
        player.playVideo()
      }
    } catch {
      this.onVideoError(-1)
    }
  }

  private onVideoState(state: number) {
    this.ytClock?.setState(state)
    if (this.mode !== "video") return
    this.opts.onChange({ playing: state === YT_STATE.PLAYING || state === YT_STATE.BUFFERING })
  }

  private onVideoError(code: number) {
    if (code !== -1 && !YT_EMBED_ERRORS.has(code)) return
    this.opts.onChange({ videoOk: false, error: "video" })
    if (this.mode === "video") this.setMode("solo")
  }

  // ── Modes ──────────────────────────────────────────────────────────────────

  private useSolo() {
    if (!this.timeline) return
    const pos = this.clock?.now() ?? 0
    const clock = new AudioClock(this.ctx, this.timeline.duration, () => this.opts.onChange({ playing: false }))
    clock.seek(pos)
    clock.setRate(this.rate.solo)
    this.clock = clock
    this.applyMode()
  }

  setMode(mode: PlayerMode) {
    if (mode === this.mode && this.clock) return
    const pos = this.clock?.now() ?? 0
    const wasPlaying = this.clock?.playing() ?? false
    this.clock?.pause()
    this.mode = mode
    if (mode === "video") {
      if (!this.ytClock) {
        this.pendingPos = pos
        this.engine.attach(null)
        this.clock = null
        this.opts.onChange({ mode, playing: false })
        void this.startVideo()
        return
      }
      this.clock = this.videoClock()
      this.clock.seek(pos)
      this.applyMode()
      if (wasPlaying) this.clock.play()
    } else {
      this.useSolo()
      this.clock?.seek(pos)
      if (wasPlaying) this.play()
    }
    this.opts.onChange({ mode, playing: this.clock?.playing() ?? false })
  }

  /** Rellotge del mode vídeo: el del vídeo o, amb arranjament, el que hi fa els salts. */
  private videoClock(): MediaClock {
    return this.planClock ?? (this.ytClock as YouTubeClock)
  }

  /** En mode vídeo el motor no programa res; en mode sol segueix el rellotge de l'àudio. */
  private applyMode() {
    if (this.mode === "video") {
      this.engine.attach(null)
    } else {
      this.engine.setLevels(this.mix)
      this.engine.attach(this.clock)
      this.rearrange()
    }
    this.opts.onChange({ rate: this.rate[this.mode] })
  }

  // ── Arranjament ────────────────────────────────────────────────────────────

  private currentStyle(): StyleDef | null {
    return this.styles.get(this.style) ?? this.styles.get("pop") ?? null
  }

  private currentTracks(): TrackId[] {
    const st = this.currentStyle()
    return st ? activeTracks(st) : []
  }

  /** Patró de cada secció de la cronologia, segons el mapa de seccions de l'estil. */
  private sectionPatterns(style: StyleDef): string[] {
    if (!this.timeline) return []
    const blocks = parse(this.sectionContent.replace(/\r/g, "")).blocks
    return this.timeline.sections.map((s) => {
      const b = blocks[s.block]
      const type = b?.kind === "section" ? getSectionType(b.name.replace(/<[^>]*>/g, "")) : null
      return patternForSlot(style, type ?? "Estrofa")?.id ?? ""
    })
  }

  /** Sona el que es veu: acords transposats + celleta. */
  private rearrange() {
    const style = this.currentStyle()
    if (!this.timeline || !style) return
    const pitchShift = this.semitones + this.opts.capo
    const events = arrange(this.timeline, {
      style,
      pitchShift,
      groove: this.groove,
      sectionPatterns: this.sectionPatterns(style),
    })
    this.engine.configure(style)
    this.engine.setEvents(events)
    const sets = sampleSetsOf(events)
    if (sets.size === 0) {
      this.soundsReady = Promise.resolve()
      this.soundsLoaded = true
      return
    }
    this.soundsLoaded = false
    this.opts.onChange({ soundsLoading: true })
    const ready = this.engine.ensureSamples(sets)
    this.soundsReady = ready
    void ready.then(() => {
      if (this.destroyed || this.soundsReady !== ready) return
      this.soundsLoaded = true
      this.opts.onChange({ soundsLoading: false })
    })
  }

  setStyle(style: string) {
    if (!this.styles.has(style)) return
    this.style = style
    if (this.mode === "solo") this.rearrange()
    this.opts.onChange({ style, styleSource: "user", tracks: this.currentTracks() })
  }

  setSemitones(semitones: number) {
    if (semitones === this.semitones) return
    this.semitones = semitones
    if (this.mode === "solo") this.rearrange()
  }

  setMix(mix: Partial<Mix>) {
    this.mix = { ...this.mix, ...mix }
    this.engine.setLevels(this.mix)
  }

  getMix(): Mix {
    return { ...this.mix }
  }

  /** Mescla desada (localStorage) de l'usuari, ja migrada (options.ts, `restoreMix`). */
  restoreMix(saved: Mix) {
    this.mix = { ...DEFAULT_MIX, ...saved }
    this.engine.setLevels(this.mix)
  }

  setRate(rate: number) {
    this.rate[this.mode] = rate
    this.clock?.setRate(rate)
    this.engine.resync()
    // En mode vídeo, YouTube la confirmarà (onPlaybackRateChange)
    this.opts.onChange({ rate })
  }

  // ── Transport ──────────────────────────────────────────────────────────────

  /** Posició actual (ms de l'àudio original); en mode sol, el que ja se sent. */
  now(): number {
    if (!this.clock) return 0
    if (this.clock instanceof AudioClock) return Math.max(this.clock.heardNow(), 0)
    return this.clock.now()
  }

  isPlaying(): boolean {
    return this.clock?.playing() ?? false
  }

  play() {
    if (!this.clock || !this.timeline) return
    void this.ctx.resume()
    if (this.mode === "video") {
      this.clock.play()
      return
    }
    // Sol: primer, les mostres dels instruments (només el primer cop triga)
    if (!this.soundsLoaded) {
      if (this.waitingSounds) return
      this.waitingSounds = true
      const ready = this.soundsReady
      void ready.then(() => {
        if (!this.waitingSounds || this.destroyed) return
        this.waitingSounds = false
        this.startSolo()
      })
      return
    }
    this.startSolo()
  }

  /** Sol: des de l'inici del compàs, amb un compàs de compte enrere. */
  private startSolo() {
    if (!this.clock || !this.timeline) return
    const tl = this.timeline
    let pos = this.clock.now()
    if (pos >= tl.duration - 500) pos = 0
    if (pos < tl.firstChordT) pos = tl.firstChordT
    pos = barStartAt(tl, pos)
    this.clock.seek(pos)
    const pulse = tl.pulses.find((p) => p.t >= pos) ?? tl.pulses[0]
    const delay = pulse ? this.engine.countIn(tl.pulsesPerBar, pulse.dur, this.rate.solo) : 0
    ;(this.clock as AudioClock).play(delay)
    this.engine.resync(pos)
    this.opts.onChange({ playing: true })
  }

  pause() {
    this.waitingSounds = false
    if (!this.clock) return
    this.clock.pause()
    this.engine.stopAll()
    if (this.mode === "solo") this.opts.onChange({ playing: false })
  }

  toggle() {
    if (this.isPlaying() || this.waitingSounds) this.pause()
    else this.play()
  }

  seek(ms: number) {
    if (!this.clock) return
    this.clock.seek(ms)
    this.engine.resync(ms)
  }

  destroy() {
    this.destroyed = true
    document.removeEventListener("visibilitychange", this.onVisibility)
    this.engine.destroy()
    this.clock?.destroy()
    this.planClock?.destroy()
    try {
      this.yt?.destroy()
    } catch {
      // l'iframe ja no hi és
    }
    void this.ctx.close()
  }
}

/** Estils de l'API (base + modificats i nous de l'admin); si no hi arriba, els base. */
async function loadStyles(): Promise<{ styles: StyleDef[]; hidden: string[] }> {
  try {
    const res = await fetch("/api/player/styles")
    if (!res.ok) throw new Error(String(res.status))
    const data = (await res.json()) as { styles?: StyleDef[]; hidden?: string[] }
    if (Array.isArray(data.styles) && data.styles.length) return { styles: data.styles, hidden: data.hidden ?? [] }
  } catch {
    // sense xarxa o ruta: els base
  }
  return { styles: builtinStyles(), hidden: [] }
}
