"use client"
/**
 * Diàleg de l'orgue Hammond (pista de teclat amb timbre organ-*): preset de partida, els nou
 * tirants, percussió, clic, saturació i el Leslie (mode, velocitats, inèrcia, vibrato, tremolo i
 * equilibri entre el rotor greu i la botzina). «Torna al preset» treu els retocs.
 */

import { useEffect } from "react"
import { getT } from "@/lib/i18n"
import { TIMBRES, isOrganTimbre, organOf, type LeslieMode, type OrganSettings, type TrackDef } from "@/lib/player/styleModel"
import { IconPlay, IconX } from "@/components/shared/Icons"

type Leslie = OrganSettings["leslie"]

export function OrganDialog({
  def,
  onChange,
  onClose,
  onTest,
}: {
  def: TrackDef
  onChange: (d: TrackDef) => void
  onClose: () => void
  onTest: () => void
}) {
  const te = getT().admin.styles.editor
  const o = organOf(def)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const set = (patch: Partial<OrganSettings>) => onChange({ ...def, organ: { ...structuredClone(o), ...patch } })
  const setLeslie = (patch: Partial<Leslie>) => set({ leslie: { ...o.leslie, ...patch } })
  const withoutOrgan = (): TrackDef => {
    const { organ: _organ, ...rest } = def
    void _organ
    return rest
  }

  const slider = (label: string, value: number, min: number, max: number, step: number, shown: string, on: (v: number) => void) => (
    <label className="se-field">
      <span>
        {label} <em>{shown}</em>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => on(Number(e.target.value))} />
    </label>
  )
  const pct = (v: number) => `${Math.round(v * 100)} %`

  return (
    <div className="eq-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="eq-dialog organ-dialog" role="dialog" aria-label={te.orgueTitol}>
        <div className="eq-head">
          <strong>{te.orgueTitol}</strong>
          <button type="button" className="btn-xs" title={te.provaHint} onClick={onTest}>
            <IconPlay /> {te.prova}
          </button>
          {def.organ && (
            <button type="button" className="btn-xs" onClick={() => onChange(withoutOrgan())}>
              {te.orgueRestaura}
            </button>
          )}
          <button type="button" className="se-icon-btn" title={te.tanca} onClick={onClose}>
            <IconX />
          </button>
        </div>

        <div className="organ-cols">
          <div className="organ-col">
            <label className="se-field">
              <span>{te.orguePreset}</span>
              <select value={def.timbre} onChange={(e) => onChange({ ...withoutOrgan(), timbre: e.target.value })}>
                {TIMBRES.keys.filter(isOrganTimbre).map((x) => (
                  <option key={x} value={x}>
                    {te.timbres[x] ?? x}
                  </option>
                ))}
              </select>
            </label>
            <span className="organ-label">{te.orgueTirants}</span>
            <div className="organ-bars">
              {o.drawbars.map((v, i) => (
                <label key={i} className={`organ-bar organ-bar-${i < 2 ? "sub" : i < 4 || i === 5 || i === 8 ? "white" : "black"}`}>
                  <input
                    type="range"
                    min={0}
                    max={8}
                    step={1}
                    value={v}
                    aria-label={te.orgueTirantsNoms[i]}
                    onChange={(e) => {
                      const drawbars = [...o.drawbars]
                      drawbars[i] = Number(e.target.value)
                      set({ drawbars })
                    }}
                  />
                  <b>{v}</b>
                  <small>{te.orgueTirantsNoms[i]}</small>
                </label>
              ))}
            </div>
            <div className="organ-row">
              <label className="se-field se-field-inline">
                <span>{te.orguePerc}</span>
                <select value={o.perc} onChange={(e) => set({ perc: Number(e.target.value) as OrganSettings["perc"] })}>
                  {[0, 2, 3].map((p) => (
                    <option key={p} value={p}>
                      {te.orguePercOpcions[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="se-check">
                <input type="checkbox" checked={o.percSoft} disabled={!o.perc} onChange={(e) => set({ percSoft: e.target.checked })} />
                {te.orguePercSuau}
              </label>
              <label className="se-check">
                <input type="checkbox" checked={o.percFast} disabled={!o.perc} onChange={(e) => set({ percFast: e.target.checked })} />
                {te.orguePercRapida}
              </label>
            </div>
            {slider(te.orgueClic, o.click, 0, 1, 0.01, pct(o.click), (click) => set({ click }))}
            {slider(te.orgueDrive, o.drive, 0, 1, 0.01, pct(o.drive), (drive) => set({ drive }))}
          </div>

          <div className="organ-col">
            <span className="organ-label">{te.leslie}</span>
            <div className="organ-modes" role="radiogroup" aria-label={te.leslie}>
              {(["stop", "slow", "fast"] as LeslieMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={o.leslie.mode === m}
                  className={`mx-btn mx-wide${o.leslie.mode === m ? " is-active" : ""}`}
                  onClick={() => setLeslie({ mode: m })}
                >
                  {te.leslieModes[m]}
                </button>
              ))}
            </div>
            {slider(te.leslieLent, o.leslie.slow, 0.1, 3, 0.01, `${o.leslie.slow.toFixed(2)} Hz`, (slow) => setLeslie({ slow }))}
            {slider(te.leslieRapid, o.leslie.fast, 3, 10, 0.05, `${o.leslie.fast.toFixed(1)} Hz`, (fast) => setLeslie({ fast }))}
            {slider(te.leslieAccel, o.leslie.accel, 0.05, 3, 0.05, `${o.leslie.accel.toFixed(2)} s`, (accel) => setLeslie({ accel }))}
            {slider(te.leslieProf, o.leslie.depth, 0, 1, 0.01, pct(o.leslie.depth), (depth) => setLeslie({ depth }))}
            {slider(te.leslieTrem, o.leslie.tremolo, 0, 1, 0.01, pct(o.leslie.tremolo), (tremolo) => setLeslie({ tremolo }))}
            {slider(
              te.leslieBalanc,
              o.leslie.balance,
              -1,
              1,
              0.05,
              o.leslie.balance === 0 ? "0" : `${o.leslie.balance > 0 ? "+" : ""}${Math.round(o.leslie.balance * 100)}`,
              (balance) => setLeslie({ balance }),
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

