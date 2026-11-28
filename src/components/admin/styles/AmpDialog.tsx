"use client"
/**
 * Diàleg de l'amplificador de la guitarra elèctrica: preset (el timbre de la pista) i retocs de
 * guany, to i nivell. «Torna al preset» treu els retocs. El volum el compensa el motor (amp.ts).
 */

import { useEffect } from "react"
import { getT } from "@/lib/i18n"
import { AMP_PRESETS, TIMBRES, type AmpSettings, type TrackDef } from "@/lib/player/styleModel"
import { IconX } from "@/components/shared/Icons"

export function AmpDialog({ def, onChange, onClose }: { def: TrackDef; onChange: (d: TrackDef) => void; onClose: () => void }) {
  const te = getT().admin.styles.editor
  const amp: AmpSettings = def.amp ?? AMP_PRESETS[def.timbre] ?? AMP_PRESETS.clean

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const set = (patch: Partial<AmpSettings>) => onChange({ ...def, amp: { ...amp, ...patch } })
  const knob = (key: keyof AmpSettings, label: string, min: number, max: number) => (
    <label className="se-field">
      <span>
        {label} <em>{key === "gain" || key === "level" ? `${Math.round(amp[key] * 100)} %` : `${amp[key] > 0 ? "+" : ""}${Math.round(amp[key] * 10)}`}</em>
      </span>
      <input type="range" min={min} max={max} step={0.01} value={amp[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} />
    </label>
  )

  return (
    <div className="eq-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="eq-dialog amp-dialog" role="dialog" aria-label={te.ampTitol}>
        <div className="eq-head">
          <strong>{te.ampTitol}</strong>
          {def.amp && (
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                const { amp: _amp, ...rest } = def
                void _amp
                onChange(rest)
              }}
            >
              {te.ampRestaura}
            </button>
          )}
          <button type="button" className="se-icon-btn" title={te.tanca} onClick={onClose}>
            <IconX />
          </button>
        </div>
        <label className="se-field">
          <span>{te.ampPreset}</span>
          <select
            value={def.timbre}
            onChange={(e) => {
              const { amp: _amp, ...rest } = def
              void _amp
              onChange({ ...rest, timbre: e.target.value })
            }}
          >
            {TIMBRES.electric.map((x) => (
              <option key={x} value={x}>
                {te.timbres[x] ?? x}
              </option>
            ))}
          </select>
        </label>
        {knob("gain", te.ampGuany, 0, 1)}
        {knob("bass", te.ampGreus, -1, 1)}
        {knob("mid", te.ampMitjos, -1, 1)}
        {knob("treble", te.ampAguts, -1, 1)}
        {knob("level", te.ampNivell, 0, 1.5)}
        <p className="se-hint">{te.ampHint}</p>
      </div>
    </div>
  )
}
