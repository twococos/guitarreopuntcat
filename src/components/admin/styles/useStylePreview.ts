"use client"
/**
 * Prova d'un estil a l'editor de l'admin: el motor real del reproductor (engine.ts) sobre una
 * cronologia sintètica (testTimeline.ts) amb un rellotge en bucle. Cada canvi de l'estil torna a
 * fer l'arranjament sense aturar el so.
 *  - "loop": el patró que s'edita, en bucle (un fill: tres compassos del patró d'on surt i el fill
 *    abans d'un compàs del patró on va).
 *  - "sequence": la cançó tipus amb el mapa de seccions (intro, estrofa, tornada, estrofa, tornada
 *    i outro), amb fills, crash i final.
 * També fa sonar una nota sola (`audition`) en posar-la a la graella.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { arrange } from "@/lib/player/arrange"
import { createUnlockedAudioContext } from "@/lib/player/audioUnlock"
import { LoopClock } from "@/lib/player/clocks"
import { AccompanimentEngine } from "@/lib/player/engine"
import { sampleSetsOf } from "@/lib/player/sampler"
import {
  SECTION_SLOTS,
  fillsFor,
  mainPatterns,
  patternById,
  patternForSlot,
  type Pattern,
  type SectionMap,
  type StyleDef,
  type TrackId,
} from "@/lib/player/styleModel"
import { testTimeline, type TestSection, type TestTimeline } from "@/lib/player/testTimeline"

export type PreviewMode = "loop" | "sequence"

export interface PreviewOptions {
  /** Patró que s'edita. */
  pattern: string
  mode: PreviewMode
  chords: string[]
  bpm: number
  /** Mut / solo de la prova (engine.setGates). */
  gates: Partial<Record<string, number>>
}

const roundUp = (x: number, m: number) => Math.ceil(Math.max(x, 1) / m) * m

/** Seccions de la prova i l'estil tal com sona (transicions ajustades al mode). */
function plan(style: StyleDef, o: PreviewOptions): { sections: TestSection[]; style: StyleDef } {
  const first = mainPatterns(style)[0]?.id ?? ""
  if (style.feel === "free") {
    return { sections: [{ pattern: first, bars: Math.max(o.chords.length * 2, 4) }], style }
  }
  const barsOf = (id: string) => patternById(style, id)?.bars ?? 1
  if (o.mode === "sequence") {
    const slot = (s: (typeof SECTION_SLOTS)[number]) => patternForSlot(style, s)?.id ?? first
    const verse = slot("Estrofa")
    const chorus = slot("Tornada")
    const sections: TestSection[] = []
    const start = slot("_start")
    if (start !== verse) sections.push({ pattern: start, bars: Math.max(barsOf(start), 2) })
    const vb = roundUp(Math.max(o.chords.length, 4), barsOf(verse))
    const cb = roundUp(Math.max(o.chords.length, 4), barsOf(chorus))
    sections.push({ pattern: verse, bars: vb }, { pattern: chorus, bars: cb }, { pattern: verse, bars: vb }, { pattern: chorus, bars: cb })
    const end = style.sectionMap._end
    if (end) sections.push({ pattern: end, bars: Math.max(barsOf(end), 2) })
    return { sections, style }
  }
  const quiet: StyleDef["transitions"] = { ...style.transitions, crashOnSection: false, outroRing: false }
  const p = patternById(style, o.pattern)
  if (p?.kind === "fill") {
    // D'on surt i on va: el primer destí del fill (o la tornada); d'on, un altre patró
    const mains = mainPatterns(style)
    const to = p.to?.[0] ?? patternForSlot(style, "Tornada")?.id ?? first
    const from = mains.find((m) => m.id !== to)?.id ?? to
    const only: StyleDef = { ...style, patterns: style.patterns.filter((x) => x.kind === "main" || x.id === p.id) }
    // Si el fill no va cap al destí triat (en té d'altres), el fem anar a qualsevol
    const fillOk = fillsFor(only, to).some((f) => f.id === p.id)
    const patterns = fillOk ? only.patterns : only.patterns.map((x) => (x.id === p.id ? { ...x, to: [] } : x))
    return {
      sections: [{ pattern: from, bars: Math.max(4, p.bars + 1) }, { pattern: to, bars: 1 }],
      style: { ...only, patterns, transitions: { ...quiet, fillBefore: "every-section" } },
    }
  }
  const id = p?.id ?? first
  return { sections: [{ pattern: id, bars: roundUp(o.chords.length, barsOf(id)) }], style: { ...style, transitions: quiet } }
}

/** Estil d'una sola nota (per escoltar-la): la pista i un compàs amb la nota a la franja 0. */
function auditionStyle(style: StyleDef, track: TrackId, lane: string, vel: number, len: number | undefined): StyleDef {
  const p: Pattern = { id: "a", name: "a", kind: "main", bars: 1, events: [{ step: 0, track, lane, vel, ...(len ? { len } : {}) }] }
  const sectionMap = Object.fromEntries(SECTION_SLOTS.map((s) => [s, s === "_end" ? "" : "a"])) as SectionMap
  return {
    ...style,
    tracks: { [track]: style.tracks[track] },
    patterns: [p],
    sectionMap,
    humanize: { ms: 0, vel: 0 },
    transitions: { fillBefore: "never", crashOnSection: false, outroRing: false },
  }
}

export function useStylePreview(style: StyleDef | null, opts: PreviewOptions) {
  const ctxRef = useRef<AudioContext | null>(null)
  const engineRef = useRef<AccompanimentEngine | null>(null)
  const clockRef = useRef<LoopClock | null>(null)
  const testRef = useRef<TestTimeline | null>(null)
  const [playing, setPlaying] = useState(false)
  const [soundsLoading, setSoundsLoading] = useState(false)
  const latest = useRef({ style, opts })
  latest.current = { style, opts }

  /** Context i motor (es creen dins el primer gest de l'usuari). */
  const ensureEngine = useCallback((): AccompanimentEngine => {
    if (!ctxRef.current) {
      // Dins el clic: el context d'àudio i el desbloqueig d'iOS
      ctxRef.current = createUnlockedAudioContext()
      engineRef.current = new AccompanimentEngine(ctxRef.current)
      engineRef.current.setLevels({ acoustic: 1, electric: 1, keys: 1, bass: 1, drums: 1, click: 0 })
      clockRef.current = new LoopClock(ctxRef.current, 1000)
    }
    void ctxRef.current.resume()
    return engineRef.current!
  }, [])

  /** Torna a fer l'arranjament amb l'estil i les opcions actuals. Retorna quan els sons hi són. */
  const rebuild = useCallback(async () => {
    const engine = engineRef.current
    const clock = clockRef.current
    const { style: st, opts: o } = latest.current
    if (!engine || !clock || !st) return
    const p = plan(st, o)
    const test = testTimeline({
      chords: o.chords,
      bpm: o.bpm,
      pulsesPerBar: st.pulses,
      compound: st.feel === "compound",
      sections: p.sections,
    })
    testRef.current = test
    const events = arrange(test.tl, { style: p.style, pitchShift: 0, sectionPatterns: test.patterns })
    engine.configure(p.style)
    engine.setGates(o.gates)
    engine.setEvents(events)
    clock.setDuration(test.tl.duration)
    const sets = sampleSetsOf(events)
    if (sets.size) {
      setSoundsLoading(true)
      await engine.ensureSamples(sets)
      setSoundsLoading(false)
    }
  }, [])

  // Cada canvi, mentre sona: es refà (amb un petit retard, que arrossegar notes en fa molts)
  const key = JSON.stringify([style, opts.pattern, opts.mode, opts.chords, opts.bpm])
  useEffect(() => {
    if (!playing) return
    const id = setTimeout(() => void rebuild(), 150)
    return () => clearTimeout(id)
  }, [key, playing, rebuild])

  // Mut i solo: sense refer l'arranjament
  const gatesKey = JSON.stringify(opts.gates)
  useEffect(() => {
    engineRef.current?.setGates(latest.current.opts.gates)
  }, [gatesKey])

  // Nivells, EQ i amplificador en directe (també quan no sona: per a les notes escoltades)
  useEffect(() => {
    if (style) engineRef.current?.configure(style)
  }, [style])

  const play = useCallback(async () => {
    if (!latest.current.style) return
    const engine = ensureEngine()
    setPlaying(true)
    await rebuild()
    const clock = clockRef.current!
    clock.play(0)
    engine.attach(clock)
    engine.resync(0)
  }, [ensureEngine, rebuild])

  const stop = useCallback(() => {
    clockRef.current?.pause()
    clockRef.current?.seek(0)
    engineRef.current?.attach(null)
    setPlaying(false)
  }, [])

  const toggle = useCallback(() => {
    if (playing) stop()
    else void play()
  }, [playing, play, stop])

  /** Fa sonar una nota sola amb el primer acord de la prova. `over`: l'estil, si acaba de canviar. */
  const audition = useCallback(
    (track: TrackId, lane: string, vel: number, len?: number, over?: StyleDef) => {
      const st = over ?? latest.current.style
      if (!st || !st.tracks[track]) return
      const engine = ensureEngine()
      const o = latest.current.opts
      const mini = auditionStyle(st, track, lane, vel, len)
      const test = testTimeline({
        chords: [o.chords[0] ?? "C"],
        bpm: o.bpm,
        pulsesPerBar: st.pulses,
        compound: st.feel === "compound",
        sections: [{ pattern: "a", bars: 1 }],
      })
      const events = arrange(test.tl, { style: mini, pitchShift: 0, sectionPatterns: test.patterns }).filter((e) => e.track === track)
      if (!playing) engine.configure(st)
      void engine.playNow(events)
    },
    [ensureEngine, playing],
  )

  useEffect(
    () => () => {
      engineRef.current?.destroy()
      void ctxRef.current?.close()
    },
    [],
  )

  /**
   * Franja del patró `id` que sona ara (per al capçal de la graella), o null si ara no sona
   * aquest patró. `n` = franges per compàs; `bars` = compassos del patró; `fill`: és un fill.
   */
  const stepNow = useCallback((id: string, fill: boolean, n: number, bars: number): number | null => {
    const clock = clockRef.current
    const test = testRef.current
    if (!clock || !test || !clock.playing()) return null
    const t = clock.now()
    if (t < 0) return null
    let i = 0
    while (i + 1 < test.sections.length && test.sections[i + 1].start <= t) i++
    const sec = test.sections[i]
    const local = t - sec.start
    const bar = Math.floor(local / test.barMs)
    const step = Math.floor(((local % test.barMs) / test.barMs) * n)
    if (fill) {
      const from = sec.bars - bars
      if (i + 1 >= test.sections.length || bar < from) return null
      return (bar - from) * n + step
    }
    if (sec.pattern !== id) return null
    return (bar % bars) * n + step
  }, [])

  return { playing, soundsLoading, toggle, stop, stepNow, audition }
}
