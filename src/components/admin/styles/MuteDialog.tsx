"use client"
/**
 * Diàleg de les notes apagades d'una guitarra (palm mute, rasguejos curts, xoc): cop de pua, to
 * (tall dels aguts), cua i sala. El nivell i l'EQ són a la subtira «Mute» del mesclador.
 */

import { useEffect } from "react"
import { getT } from "@/lib/i18n"
import { DEFAULT_MUTE, MUTE_LIMITS, muteOf, type MuteSettings, type TrackDef } from "@/lib/player/styleModel"
import { IconPlay, IconX } from "@/components/shared/Icons"

export function MuteDialog({
  title,
  def,
  onChange,
  onClose,
  onTest,
}: {
  title: string
  def: TrackDef
  onChange: (d: TrackDef) => void
  onClose: () => void
  onTest: () => void
}) {
  const te = getT().admin.styles.editor
  const m = muteOf(def)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const set = (patch: Partial<MuteSettings>) => onChange({ ...def, mute: { ...m, ...patch } })
  const slider = (key: "attack" | "tone" | "decay" | "reverb", label: string, min: number, max: number, step: number, shown: string) => (
    <label className="se-field">
      <span>
        {label} <em>{shown}</em>
      </span>
      <input type="range" min={min} max={max} step={step} value={m[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} />
    </label>
  )
  // El to es mou en escala logarítmica (més resolució als greus)
  const [lo, hi] = MUTE_LIMITS.tone
  const toneToPos = (f: number) => Math.log(f / lo) / Math.log(hi / lo)
  const posToTone = (p: number) => Math.round(lo * Math.pow(hi / lo, p))

  return (
    <div className="eq-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="eq-dialog amp-dialog mute-dialog" role="dialog" aria-label={te.muteTitol(title)}>
        <div className="eq-head">
          <strong>{te.muteTitol(title)}</strong>
          <button type="button" className="btn-xs" title={te.provaHint} onClick={onTest}>
            <IconPlay /> {te.prova}
          </button>
          {def.mute && (
            <button
              type="button"
              className="btn-xs"
              onClick={() => onChange({ ...def, mute: { ...DEFAULT_MUTE, level: m.level, ...(m.eq ? { eq: m.eq } : {}) } })}
            >
              {te.muteRestaura}
            </button>
          )}
          <button type="button" className="se-icon-btn" title={te.tanca} onClick={onClose}>
            <IconX />
          </button>
        </div>
        {slider("attack", te.muteCop, 0, 1, 0.01, `${Math.round(m.attack * 100)} %`)}
        <label className="se-field">
          <span>
            {te.muteTo} <em>{m.tone >= 1000 ? `${(m.tone / 1000).toFixed(1)} kHz` : `${m.tone} Hz`}</em>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={toneToPos(m.tone)}
            onChange={(e) => set({ tone: posToTone(Number(e.target.value)) })}
          />
        </label>
        {slider("decay", te.muteCua, MUTE_LIMITS.decay[0], MUTE_LIMITS.decay[1], 5, `${m.decay} ms`)}
        {slider("reverb", te.muteReverb, MUTE_LIMITS.reverb[0], MUTE_LIMITS.reverb[1], 0.05, `${Math.round(m.reverb * 100)} %`)}
        <p className="se-hint">{te.muteHint}</p>
      </div>
    </div>
  )
}
