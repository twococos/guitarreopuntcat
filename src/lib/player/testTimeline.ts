/**
 * src/lib/player/testTimeline.ts — Cronologia sintètica per provar un estil a l'editor de l'admin.
 *
 * Una progressió d'acords (un per compàs, en bucle) sobre una graella regular, amb seccions
 * consecutives, cadascuna amb el patró que hi toca, perquè l'arranjador hi apliqui patrons, fills i
 * crash com en una cançó real. Pur.
 */

import type { Beat, Pulse, Timeline, TimedChord } from "./timeline"

export interface TestSection {
  /** Patró (id) de la secció. */
  pattern: string
  bars: number
}

export interface TestTimeline {
  tl: Timeline
  /** Patró de cada secció (per a `arrange`). */
  patterns: string[]
  /** Inici (ms) i compassos de cada secció, per situar el capçal. */
  sections: { pattern: string; start: number; bars: number }[]
  barMs: number
}

/** "C G Am F" o "C, G, Am, F" → acords (un per compàs). Buit → C G Am F. */
export function parseProgression(text: string): string[] {
  const list = text
    .split(/[\s,|]+/)
    .map((x) => x.trim())
    .filter((x) => /^[A-G][#b]?/.test(x))
  return list.length ? list : ["C", "G", "Am", "F"]
}

export function testTimeline(opts: {
  chords: string[]
  /** Pulsacions per minut (en 6/8, la negra amb punt). */
  bpm: number
  pulsesPerBar: number
  compound: boolean
  sections: TestSection[]
}): TestTimeline {
  const pulseMs = 60000 / Math.max(opts.bpm, 20)
  const perBar = Math.max(opts.pulsesPerBar, 1)
  const barMs = pulseMs * perBar
  const pulses: Pulse[] = []
  const beats: Beat[] = []
  const chords: TimedChord[] = []
  const sections: TestTimeline["sections"] = []
  let bar = 0
  let prev: string | null = null
  opts.sections.forEach((sec) => {
    sections.push({ pattern: sec.pattern, start: bar * barMs, bars: sec.bars })
    for (let b = 0; b < sec.bars; b++, bar++) {
      const t0 = bar * barMs
      for (let k = 0; k < perBar; k++) {
        const t = t0 + k * pulseMs
        pulses.push({ t, dur: pulseMs, bar: bar + 1, inBar: k, perBar })
        beats.push({ t, downbeat: k === 0 })
      }
      const label = opts.chords[bar % opts.chords.length]
      if (label !== prev) chords.push({ t: t0, label, source: "content", occ: -1, span: -1, sub: 0 })
      prev = label
    }
  })
  const duration = bar * barMs
  chords.push({ t: duration, label: null, source: "analysis", occ: -1, span: -1, sub: 0 })
  return {
    tl: {
      duration,
      beats,
      pulses,
      compound: opts.compound,
      pulsesPerBar: perBar,
      bpm: Math.round(opts.bpm),
      barMs,
      chords,
      occurrences: [],
      sections: sections.map((s, i) => ({ block: i, rep: 0, start: s.start, end: s.start + s.bars * barMs })),
      firstChordT: 0,
      transpose: 0,
    },
    patterns: opts.sections.map((s) => s.pattern),
    sections,
    barMs,
  }
}
