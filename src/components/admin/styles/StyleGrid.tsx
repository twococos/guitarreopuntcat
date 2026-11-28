"use client"
/**
 * Graella del seqüenciador de l'editor d'estils: un grup per pista, una fila per carril i una
 * columna per franja (línies de pulsació i de compàs). Cada nota mostra la força (alçada) i la
 * durada (amplada), si en té.
 *
 * Ratolí:
 *  - clic en una franja buida: posa una nota amb la força triada (Alt: la força d'Alt); arrossegar
 *    cap a la dreta l'allarga (guitarres, teclat i baix);
 *  - clic en una nota: la treu; arrossegar-la amunt/avall: força; la vora dreta: durada;
 *  - Alt+clic en una nota: li posa la força d'Alt;
 *  - clic dret (i arrossegar): esborra tot el que toca, a qualsevol fila.
 * Mentre sona, un capçal marca la franja (`stepNow`).
 */

import { Fragment, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { getT } from "@/lib/i18n"
import { drumSound } from "@/lib/player/drumCatalog"
import {
  LANES,
  SUSTAIN_TRACKS,
  TRACK_IDS,
  drumLanes,
  stepsPerBar,
  type Pattern,
  type Step,
  type StyleDef,
  type TrackId,
} from "@/lib/player/styleModel"
import { IconChevronDown, IconChevronRight } from "@/components/shared/Icons"
import { drumSoundLabel } from "./labels"

type LaneFamily = "guitar" | "keys" | "bass" | "drums"
const family = (t: TrackId): LaneFamily => (t === "acoustic" || t === "electric" ? "guitar" : t)

interface Drag {
  track: TrackId
  lane: string
  step: number
  mode: "vel" | "len" | "new"
  startY: number
  startVel: number
  /** Nota que ja hi era (un clic sense arrossegar la treu). */
  existed: boolean
  moved: boolean
  /** Rect de la fila i amplada d'una franja, per a la durada. */
  left: number
  cell: number
}

export interface Velocities {
  normal: number
  alt: number
}

type Key = Pick<Step, "track" | "lane" | "step">

export function StyleGrid({
  style,
  pattern,
  onChange,
  playing,
  stepNow,
  velocities,
  onAudition,
}: {
  style: StyleDef
  pattern: Pattern
  onChange: (p: Pattern) => void
  playing: boolean
  /** Franja que sona ara d'aquest patró (o null). */
  stepNow: () => number | null
  velocities: Velocities
  /** Una nota nova (o canviada de força): per fer-la sonar. */
  onAudition: (track: TrackId, lane: string, vel: number, len?: number) => void
}) {
  const te = getT().admin.styles.editor
  const n = stepsPerBar(style)
  const total = pattern.bars * n
  const wrapRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const erasing = useRef(false)
  const [collapsed, setCollapsed] = useState<Set<TrackId>>(new Set())
  const patternRef = useRef(pattern)
  patternRef.current = pattern
  const stepRef = useRef(stepNow)
  stepRef.current = stepNow

  // Capçal: una variable CSS per frame, sense re-renders
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    if (!playing) {
      el.style.setProperty("--ph", "-1")
      return
    }
    let raf = 0
    const loop = () => {
      const s = stepRef.current()
      el.style.setProperty("--ph", String(s ?? -1))
      el.classList.toggle("has-ph", s !== null)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      el.classList.remove("has-ph")
    }
  }, [playing])

  const tracks = TRACK_IDS.filter((t) => style.tracks[t])
  if (tracks.length === 0) return <p className="se-hint">{te.senseInstruments}</p>

  const find = (events: Step[], track: TrackId, lane: string, step: number) =>
    events.find((e) => e.track === track && e.lane === lane && step >= e.step && step < e.step + (e.len ?? 1))
  const same = (a: Step, b: Key) => a.track === b.track && a.lane === b.lane && a.step === b.step

  /** Canvi immediat (la referència s'actualitza ja: diversos canvis abans del render no es perden). */
  const commit = (events: Step[]) => {
    const next = { ...patternRef.current, events }
    patternRef.current = next
    onChange(next)
  }
  const update = (key: Key, patch: Partial<Step> | null) => {
    const events = patternRef.current.events
    commit(patch === null ? events.filter((e) => !same(e, key)) : events.map((e) => (same(e, key) ? { ...e, ...patch } : e)))
  }

  const stepAt = (rect: DOMRect, clientX: number) => Math.min(Math.max(Math.floor((clientX - rect.left) / (rect.width / total)), 0), total - 1)

  /** Esborra la nota que hi ha sota el punter (clic dret i arrossegar). */
  const eraseAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>(".sg-lane[data-track]")
    if (!el) return
    const track = el.dataset.track as TrackId
    const lane = el.dataset.lane ?? ""
    const hit = find(patternRef.current.events, track, lane, stepAt(el.getBoundingClientRect(), x))
    if (hit) update(hit, null)
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>, track: TrackId, lane: string) => {
    if (e.button === 2) {
      e.preventDefault()
      erasing.current = true
      e.currentTarget.setPointerCapture(e.pointerId)
      eraseAt(e.clientX, e.clientY)
      return
    }
    if (e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const cell = rect.width / total
    const step = stepAt(rect, e.clientX)
    const hit = find(patternRef.current.events, track, lane, step)
    const sustain = SUSTAIN_TRACKS.has(track)
    const vel = e.altKey ? velocities.alt : velocities.normal
    e.currentTarget.setPointerCapture(e.pointerId)
    if (hit) {
      if (e.altKey) {
        update(hit, { vel: velocities.alt })
        onAudition(track, lane, velocities.alt, hit.len)
        return
      }
      const right = rect.left + (hit.step + (hit.len ?? 1)) * cell
      const mode = sustain && e.clientX > right - Math.min(10, cell * 0.45) ? "len" : "vel"
      drag.current = { track, lane, step: hit.step, mode, startY: e.clientY, startVel: hit.vel, existed: true, moved: false, left: rect.left, cell }
      return
    }
    // Teclat i baix: una franja per defecte; les guitarres sonen fins a la nota següent
    const ev: Step = { step, track, lane, vel, ...(sustain && track !== "acoustic" && track !== "electric" ? { len: 1 } : {}) }
    commit([...patternRef.current.events, ev])
    drag.current = { track, lane, step, mode: "new", startY: e.clientY, startVel: vel, existed: false, moved: false, left: rect.left, cell }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (erasing.current) {
      eraseAt(e.clientX, e.clientY)
      return
    }
    const d = drag.current
    if (!d) return
    if (d.mode === "vel") {
      const dy = d.startY - e.clientY
      if (Math.abs(dy) > 3) d.moved = true
      if (!d.moved) return
      const vel = Math.round(Math.min(Math.max(d.startVel + dy / 120, 0.05), 1) * 100) / 100
      update(d, { vel })
      return
    }
    // Durada: arrossegant la vora d'una nota o en crear-la (només a les pistes que en tenen)
    if (!SUSTAIN_TRACKS.has(d.track)) return
    const len = Math.min(Math.max(Math.round((e.clientX - d.left) / d.cell - d.step), 1), total - d.step)
    const cur = find(patternRef.current.events, d.track, d.lane, d.step)
    if (d.mode === "new" && !d.moved && len <= 1 && !cur?.len) return
    d.moved = true
    if (cur && cur.len !== len) update(d, { len })
  }

  const onPointerUp = () => {
    if (erasing.current) {
      erasing.current = false
      return
    }
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.existed && !d.moved && d.mode === "vel") {
      update(d, null)
      return
    }
    const cur = find(patternRef.current.events, d.track, d.lane, d.step)
    if (cur && (d.mode === "new" || d.moved)) onAudition(d.track, d.lane, cur.vel, cur.len)
  }

  const cellClass = (s: number) =>
    s % n === 0
      ? "sg-cell is-bar"
      : s % style.sub === 0
        ? "sg-cell is-beat"
        : // Amb semicorxeres (o sextets), la meitat de la pulsació també es marca
          style.sub >= 4 && style.sub % 2 === 0 && s % (style.sub / 2) === 0
          ? "sg-cell is-half"
          : "sg-cell"

  const lanesOf = (track: TrackId) => (track === "drums" ? drumLanes(style) : LANES[track])
  const laneLabel = (track: TrackId, lane: string): { text: string; title: string } => {
    const fam = family(track)
    const text = te.carrils[fam][lane] ?? lane
    if (track === "drums" && lane.startsWith("perc")) {
      const snd = drumSound(style.tracks.drums?.pieces?.[lane]?.sound)
      const name = snd ? drumSoundLabel(snd) : text
      return { text: name, title: `${text} · ${name}` }
    }
    return { text, title: te.carrilsHint[fam][lane] ?? text }
  }

  return (
    <div
      className="sg-wrap"
      ref={wrapRef}
      style={{ ["--total" as string]: total }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="sg-ruler">
        <span className="sg-label" />
        <div className="sg-lane sg-lane-ruler">
          {Array.from({ length: total }, (_, s) => (
            <span key={s} className={cellClass(s)}>
              {s % style.sub === 0 ? (s % n === 0 ? `${s / n + 1}` : `${Math.floor((s % n) / style.sub) + 1}`) : ""}
            </span>
          ))}
        </div>
      </div>
      {tracks.map((track) => {
        const fam = family(track)
        const isCollapsed = collapsed.has(track)
        const used = new Set(pattern.events.filter((e) => e.track === track).map((e) => e.lane))
        return (
          <Fragment key={track}>
            <button
              type="button"
              className="sg-track-head"
              onClick={() =>
                setCollapsed((c) => {
                  const next = new Set(c)
                  if (next.has(track)) next.delete(track)
                  else next.add(track)
                  return next
                })
              }
            >
              {isCollapsed ? <IconChevronRight /> : <IconChevronDown />} {te.pistes[track]}
              <span className="sg-track-timbre">{te.timbres[style.tracks[track]!.timbre] ?? ""}</span>
            </button>
            {!isCollapsed &&
              lanesOf(track).map((lane) => {
                const label = laneLabel(track, lane)
                return (
                  <div key={lane} className={`sg-row${used.has(lane) ? " is-used" : ""}`}>
                    <span className="sg-label" title={label.title}>
                      {label.text}
                    </span>
                    <div
                      className="sg-lane"
                      data-track={track}
                      data-lane={lane}
                      onPointerDown={(e) => onPointerDown(e, track, lane)}
                      onPointerMove={onPointerMove}
                      onPointerUp={onPointerUp}
                      onPointerCancel={onPointerUp}
                    >
                      {Array.from({ length: total }, (_, s) => (
                        <span key={s} className={cellClass(s)} />
                      ))}
                      {pattern.events
                        .filter((e) => e.track === track && e.lane === lane)
                        .map((e) => (
                          <span
                            key={e.step}
                            className={`sg-note sg-note-${fam}${SUSTAIN_TRACKS.has(track) ? " is-sustain" : ""}`}
                            style={{
                              left: `${(e.step / total) * 100}%`,
                              width: `${((e.len ?? 1) / total) * 100}%`,
                              ["--vel" as string]: e.vel,
                            }}
                            title={`${Math.round(e.vel * 100)} %`}
                          />
                        ))}
                    </div>
                  </div>
                )
              })}
          </Fragment>
        )
      })}
      <div className="sg-playhead" aria-hidden="true" />
    </div>
  )
}
