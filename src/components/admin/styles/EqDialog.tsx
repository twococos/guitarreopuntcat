"use client"
/**
 * Diàleg de l'EQ d'un canal del mesclador: la corba de resposta (freqüència logarítmica de 20 Hz a
 * 20 kHz, ±18 dB) amb un punt per banda. Arrossegar un punt: freqüència i guany (el passaalt, només
 * freqüència); roda: amplada (Q); doble clic: a zero. Els canvis sonen en directe a la prova.
 */

import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react"
import { getT } from "@/lib/i18n"
import { EQ_MAX_DB, EQ_MAX_F, EQ_MIN_F, bandResponse, eqResponse, flatEq, logFreqs, type EqBand } from "@/lib/player/eq"
import { IconX } from "@/components/shared/Icons"

const W = 640
const H = 260
const PAD = 14
const COLORS = ["#7f8c8d", "#2471a3", "#27ae60", "#b7791f", "#8e44ad"]
const FREQS = logFreqs(240)
const GRID_F = [50, 100, 200, 500, 1000, 2000, 5000, 10000]
const GRID_DB = [-12, -6, 0, 6, 12]

const xOf = (f: number) => (Math.log(f / EQ_MIN_F) / Math.log(EQ_MAX_F / EQ_MIN_F)) * W
const fOf = (x: number) => EQ_MIN_F * Math.pow(EQ_MAX_F / EQ_MIN_F, Math.min(Math.max(x / W, 0), 1))
const yOf = (g: number) => H / 2 - (g / EQ_MAX_DB) * (H / 2 - PAD)
const gOf = (y: number) => Math.min(Math.max(((H / 2 - y) / (H / 2 - PAD)) * EQ_MAX_DB, -EQ_MAX_DB), EQ_MAX_DB)

function path(values: number[]): string {
  return values
    .map((g, i) => `${i === 0 ? "M" : "L"}${xOf(FREQS[i]).toFixed(1)},${yOf(Math.max(Math.min(g, EQ_MAX_DB + 2), -EQ_MAX_DB - 2)).toFixed(1)}`)
    .join(" ")
}

const fmtF = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`)

export function EqDialog({
  title,
  bands: input,
  onChange,
  onClose,
}: {
  title: string
  bands: EqBand[] | undefined
  onChange: (bands: EqBand[]) => void
  onClose: () => void
}) {
  const te = getT().admin.styles.editor
  const bands = input && input.length === 5 ? input : flatEq()
  const svgRef = useRef<SVGSVGElement>(null)
  const dragging = useRef<number | null>(null)
  const bandsRef = useRef(bands)
  bandsRef.current = bands

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const set = (i: number, patch: Partial<EqBand>) => {
    const next = bandsRef.current.map((b, k) => (k === i ? { ...b, ...patch } : b))
    bandsRef.current = next
    onChange(next)
  }

  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }
  }

  const onDown = (e: ReactPointerEvent<SVGCircleElement>, i: number) => {
    e.preventDefault()
    dragging.current = i
    svgRef.current?.setPointerCapture(e.pointerId)
  }
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const i = dragging.current
    if (i === null) return
    const { x, y } = local(e)
    const b = bandsRef.current[i]
    const f = Math.round(fOf(x))
    set(i, b.type === "highpass" ? { f, on: true } : { f, g: Math.round(gOf(y) * 10) / 10, on: true })
  }
  const onUp = () => {
    dragging.current = null
  }
  const onWheel = (e: ReactWheelEvent<SVGCircleElement>, i: number) => {
    const b = bandsRef.current[i]
    const q = Math.min(Math.max(b.q * Math.pow(1.15, -Math.sign(e.deltaY)), 0.3), 12)
    set(i, { q: Math.round(q * 100) / 100, on: true })
  }

  const total = eqResponse(bands, FREQS)

  return (
    <div className="eq-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="eq-dialog" role="dialog" aria-label={title}>
        <div className="eq-head">
          <strong>{title}</strong>
          <button type="button" className="btn-xs" onClick={() => onChange(flatEq())}>
            {te.eqReinicia}
          </button>
          <button type="button" className="se-icon-btn" title={te.tanca} onClick={onClose}>
            <IconX />
          </button>
        </div>
        <svg
          ref={svgRef}
          className="eq-svg"
          viewBox={`0 0 ${W} ${H}`}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {GRID_F.map((f) => (
            <g key={f}>
              <line x1={xOf(f)} x2={xOf(f)} y1={0} y2={H} className="eq-grid" />
              <text x={xOf(f) + 3} y={H - 4} className="eq-axis">
                {fmtF(f)}
              </text>
            </g>
          ))}
          {GRID_DB.map((g) => (
            <g key={g}>
              <line x1={0} x2={W} y1={yOf(g)} y2={yOf(g)} className={g === 0 ? "eq-grid eq-zero" : "eq-grid"} />
              <text x={3} y={yOf(g) - 3} className="eq-axis">
                {g > 0 ? `+${g}` : g} dB
              </text>
            </g>
          ))}
          {bands.map((b, i) =>
            b.on ? (
              <path
                key={i}
                d={path(FREQS.map((f) => bandResponse(b, f)))}
                className="eq-band-curve"
                style={{ stroke: COLORS[i] }}
              />
            ) : null,
          )}
          <path d={path(total)} className="eq-curve" />
          {bands.map((b, i) => (
            <circle
              key={i}
              cx={xOf(b.f)}
              cy={yOf(b.type === "highpass" ? 0 : b.on ? b.g : 0)}
              r={8}
              className={`eq-point${b.on ? " is-on" : ""}`}
              style={{ fill: COLORS[i] }}
              onPointerDown={(e) => onDown(e, i)}
              onWheel={(e) => onWheel(e, i)}
              onDoubleClick={() => set(i, b.type === "highpass" ? { on: false } : { g: 0 })}
            >
              <title>{`${te.eqBandes[i]} · ${fmtF(b.f)}${b.type === "highpass" ? "" : ` · ${b.g > 0 ? "+" : ""}${b.g} dB`} · Q ${b.q}`}</title>
            </circle>
          ))}
        </svg>
        <div className="eq-legend">
          {bands.map((b, i) => (
            <button
              key={i}
              type="button"
              className={`eq-chip${b.on ? " is-on" : ""}`}
              style={{ ["--c" as string]: COLORS[i] }}
              onClick={() => set(i, { on: !b.on })}
            >
              <span className="eq-dot" />
              {te.eqBandes[i]}
              <small>
                {fmtF(b.f)}
                {b.type !== "highpass" && b.on ? ` · ${b.g > 0 ? "+" : ""}${b.g} dB` : ""}
              </small>
            </button>
          ))}
        </div>
        <p className="se-hint">{te.eqHint}</p>
      </div>
    </div>
  )
}
