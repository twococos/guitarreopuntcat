"use client"
/**
 * Columna d'ajustos de l'editor d'estils: ritme (pulsació, franges, swing, humanització, tempo),
 * instruments (timbre, octava, farciment; el nivell i l'EQ són al mesclador), patró de cada tipus
 * de secció i transicions.
 */

import { getT } from "@/lib/i18n"
import { SECTION_TYPES } from "@/lib/editor/sections"
import { regrid as regridStyle, setTrack as setTrackOf } from "@/lib/player/styleEdit"
import {
  LANES,
  OCTAVE_TRACKS,
  TIMBRES,
  TRACK_IDS,
  mainPatterns,
  normalizeStyle,
  type FillBefore,
  type SectionSlot,
  type StyleDef,
  type TrackDef,
  type TrackId,
} from "@/lib/player/styleModel"
import { applyPreset, type InstrumentPreset } from "@/lib/player/instrumentPresets"
import { IconPlus, IconX } from "@/components/shared/Icons"

const DEFAULT_FILL: Record<TrackId, string | undefined> = {
  acoustic: "D",
  electric: "D",
  keys: "chord",
  bass: "R",
  drums: undefined,
}

/** Timbre nou: treu els retocs que depenen del timbre (amplificador, orgue). L'enllaç al preset es
 *  manté: el preset queda «modificat» i es pot actualitzar o tornar-hi. */
function withTimbre(def: TrackDef, timbre: string): TrackDef {
  const { amp: _amp, organ: _organ, ...rest } = def
  void _amp
  void _organ
  return { ...rest, timbre }
}

/** Canvi de pulsacions o franges: les notes es recol·loquen a la mateixa pulsació. */
function regrid(style: StyleDef, pulses: number, sub: number): StyleDef {
  return normalizeStyle(regridStyle(style, pulses, sub))
}

export function StyleSettings({
  style,
  onChange,
  presets,
}: {
  style: StyleDef
  onChange: (s: StyleDef) => void
  presets: readonly InstrumentPreset[]
}) {
  const te = getT().admin.styles.editor
  const set = (patch: Partial<StyleDef>) => onChange({ ...style, ...patch })
  // Treure una pista treu també les seves notes
  const setTrack = (t: TrackId, def: TrackDef | null) => onChange(setTrackOf(style, t, def))
  const mains = mainPatterns(style)
  const slotLabel = (slot: SectionSlot) => (slot === "_start" ? te.seccioAbans : slot === "_end" ? te.seccioDespres : slot)
  const family = (t: TrackId) => (t === "acoustic" || t === "electric" ? "guitar" : t)

  return (
    <div className="se-settings">
      <section className="se-group">
        <h3>{te.ritme}</h3>
        <label className="se-field">
          <span>{te.feelLabel}</span>
          <select
            value={style.feel}
            onChange={(e) => {
              const feel = e.target.value as StyleDef["feel"]
              // 6/8: dues pulsacions de tres franges
              if (feel === "compound" && style.feel !== "compound") onChange({ ...regrid(style, 2, 3), feel })
              else set({ feel })
            }}
          >
            {(["simple", "compound", "free"] as const).map((f) => (
              <option key={f} value={f}>
                {te.feel[f]}
              </option>
            ))}
          </select>
        </label>
        {style.feel !== "free" && (
          <>
            <label className="se-field">
              <span>{te.pulsacions}</span>
              <select value={style.pulses} onChange={(e) => onChange(regrid(style, Number(e.target.value), style.sub))}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <label className="se-field">
              <span>{te.franges}</span>
              <select value={style.sub} onChange={(e) => onChange(regrid(style, style.pulses, Number(e.target.value)))}>
                {[1, 2, 3, 4, 6].map((x) => (
                  <option key={x} value={x}>
                    {x} · {(style.feel === "compound" ? te.figuresCompost : te.figures)[x]}
                  </option>
                ))}
              </select>
            </label>
            {style.sub % 2 === 0 && (
              <label className="se-field">
                <span>
                  {te.swing} <em>{Math.round(style.swing * 100)} %</em>
                </span>
                <input type="range" min={0} max={0.5} step={0.01} value={style.swing} onChange={(e) => set({ swing: Number(e.target.value) })} />
              </label>
            )}
          </>
        )}
        <label className="se-field">
          <span>
            {te.humanitzaMs} <em>{style.humanize.ms}</em>
          </span>
          <input
            type="range"
            min={0}
            max={15}
            step={1}
            value={style.humanize.ms}
            onChange={(e) => set({ humanize: { ...style.humanize, ms: Number(e.target.value) } })}
          />
        </label>
        <label className="se-field">
          <span>
            {te.humanitzaVel} <em>{Math.round(style.humanize.vel * 100)} %</em>
          </span>
          <input
            type="range"
            min={0}
            max={0.2}
            step={0.01}
            value={style.humanize.vel}
            onChange={(e) => set({ humanize: { ...style.humanize, vel: Number(e.target.value) } })}
          />
        </label>
        <div className="se-field">
          <span>{te.tempo}</span>
          <div className="se-pair">
            <input
              type="number"
              min={0}
              max={400}
              value={style.bpm[0]}
              onChange={(e) => set({ bpm: [Number(e.target.value), style.bpm[1]] })}
            />
            <span>–</span>
            <input
              type="number"
              min={0}
              max={400}
              value={style.bpm[1]}
              onChange={(e) => set({ bpm: [style.bpm[0], Number(e.target.value)] })}
            />
          </div>
        </div>
        <label className="se-field">
          <span>{te.compassos}</span>
          <input
            type="text"
            defaultValue={style.meters.join(", ")}
            onBlur={(e) => {
              const meters = e.target.value
                .split(/[\s,]+/)
                .map(Number)
                .filter((x) => Number.isInteger(x) && x >= 1 && x <= 12)
              if (meters.length) set({ meters: meters.slice(0, 6) })
            }}
          />
        </label>
      </section>

      <section className="se-group">
        <h3>{te.instruments}</h3>
        {TRACK_IDS.map((t) => {
          const def = style.tracks[t]
          if (!def) {
            return (
              <button
                key={t}
                type="button"
                className="se-add-track"
                onClick={() => setTrack(t, { timbre: TIMBRES[t][0], level: 0.8, ...(DEFAULT_FILL[t] ? { fill: DEFAULT_FILL[t] } : {}) })}
              >
                <IconPlus /> {te.pistes[t]}
              </button>
            )
          }
          const lanes = te.carrils[family(t)]
          return (
            <div key={t} className="se-track">
              <div className="se-track-head">
                <strong>{te.pistes[t]}</strong>
                <button type="button" className="se-icon-btn" title={te.treu} onClick={() => setTrack(t, null)}>
                  <IconX />
                </button>
              </div>
              <label className="se-field">
                <span>{te.timbre}</span>
                <select
                  value={def.preset && presets.some((p) => p.id === def.preset) ? `preset:${def.preset}` : def.timbre}
                  onChange={(e) => {
                    const v = e.target.value
                    const preset = v.startsWith("preset:") ? presets.find((p) => `preset:${p.id}` === v) : undefined
                    if (preset) setTrack(t, applyPreset(def, preset))
                    else setTrack(t, withTimbre(def, v))
                  }}
                >
                  <optgroup label={te.timbre}>
                    {TIMBRES[t].map((x) => (
                      <option key={x} value={x}>
                        {te.timbres[x] ?? x}
                      </option>
                    ))}
                  </optgroup>
                  {presets.some((p) => p.track === t) && (
                    <optgroup label={te.presetsDesats}>
                      {presets
                        .filter((p) => p.track === t)
                        .map((p) => (
                          <option key={p.id} value={`preset:${p.id}`}>
                            {p.name}
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </label>
              {OCTAVE_TRACKS.has(t) && (
                <label className="se-field se-field-inline">
                  <span>{te.octava}</span>
                  <select
                    value={def.octave ?? 0}
                    onChange={(e) => {
                      const octave = Number(e.target.value)
                      const { octave: _old, ...rest } = def
                      void _old
                      setTrack(t, octave ? { ...rest, octave } : rest)
                    }}
                  >
                    {[-2, -1, 0, 1, 2].map((o) => (
                      <option key={o} value={o}>
                        {o > 0 ? `+${o}` : o}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {t !== "drums" && (
                <label className="se-field" title={te.farcimentHint}>
                  <span>{te.farciment}</span>
                  <select
                    value={def.fill ?? ""}
                    onChange={(e) => {
                      const { fill: _old, ...rest } = def
                      void _old
                      setTrack(t, e.target.value ? { ...rest, fill: e.target.value } : rest)
                    }}
                  >
                    <option value="">{te.capFarciment}</option>
                    {LANES[t]
                      .filter((l) => l !== "_")
                      .map((l) => (
                        <option key={l} value={l}>
                          {lanes[l] ?? l}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </div>
          )
        })}
      </section>

      {style.feel !== "free" && (
        <>
          <section className="se-group">
            <h3 title={te.seccionsHint}>{te.seccions}</h3>
            {(["_start", ...SECTION_TYPES, "_end"] as SectionSlot[]).map((slot) => (
              <label key={slot} className="se-field se-field-inline">
                <span>{slotLabel(slot)}</span>
                <select value={style.sectionMap[slot]} onChange={(e) => set({ sectionMap: { ...style.sectionMap, [slot]: e.target.value } })}>
                  {slot === "_end" && <option value="">{te.continuaUltima}</option>}
                  {mains.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </section>

          <section className="se-group">
            <h3>{te.transicions}</h3>
            <label className="se-field">
              <span>{te.fillBeforeLabel}</span>
              <select
                value={style.transitions.fillBefore}
                onChange={(e) => set({ transitions: { ...style.transitions, fillBefore: e.target.value as FillBefore } })}
              >
                {(["never", "pattern-change", "every-section"] as const).map((f) => (
                  <option key={f} value={f}>
                    {te.fillBefore[f]}
                  </option>
                ))}
              </select>
            </label>
            <label className="se-check">
              <input
                type="checkbox"
                checked={style.transitions.crashOnSection}
                onChange={(e) => set({ transitions: { ...style.transitions, crashOnSection: e.target.checked } })}
              />
              {te.crash}
            </label>
            <label className="se-check">
              <input
                type="checkbox"
                checked={style.transitions.outroRing}
                onChange={(e) => set({ transitions: { ...style.transitions, outroRing: e.target.checked } })}
              />
              {te.outroRing}
            </label>
          </section>
        </>
      )}
    </div>
  )
}
