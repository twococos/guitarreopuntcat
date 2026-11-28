"use client"
/**
 * Botó «Preset» d'una tira del mesclador: mostra el preset enllaçat (i si els ajustos se n'han
 * apartat) i obre un menú per desar-ne un de nou, actualitzar l'enllaçat (reescriu tots els
 * estils que el fan servir), tornar als seus ajustos, desenllaçar, reanomenar o esborrar-lo.
 */

import { useEffect, useRef, useState } from "react"
import { getT } from "@/lib/i18n"
import { applyPreset, matchesPreset, unlinkPreset } from "@/lib/player/instrumentPresets"
import type { TrackDef, TrackId } from "@/lib/player/styleModel"
import type { PresetsApi } from "./useInstrumentPresets"

export function PresetMenu({
  track,
  def,
  api,
  onChange,
}: {
  track: TrackId
  def: TrackDef
  api: PresetsApi
  onChange: (d: TrackDef) => void
}) {
  const te = getT().admin.styles.editor
  // Posició del menú (fix a la finestra: el mesclador té desplaçament horitzontal i el tallaria)
  const [open, setOpen] = useState<{ top: number; left: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const linked = def.preset ? (api.presets.find((p) => p.id === def.preset) ?? null) : null
  const modified = linked ? !matchesPreset(track, def, linked) : false

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null)
    }
    const close = () => setOpen(null)
    window.addEventListener("pointerdown", onDown)
    window.addEventListener("keydown", onKey)
    window.addEventListener("scroll", close, true)
    return () => {
      window.removeEventListener("pointerdown", onDown)
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("scroll", close, true)
    }
  }, [open])

  const run = (fn: () => void | Promise<void>) => () => {
    setOpen(null)
    void fn()
  }

  const saveNew = async () => {
    const name = window.prompt(te.presetPromptNom, linked ? `${linked.name} 2` : te.pistes[track])?.trim()
    if (!name) return
    const preset = await api.create(name.slice(0, 40), track, def)
    if (preset) onChange({ ...def, preset: preset.id })
  }

  const label = linked ? linked.name : te.preset

  return (
    <div className="mx-preset" ref={box}>
      <button
        type="button"
        className={`mx-btn mx-wide${linked ? " is-active" : ""}${modified ? " is-modified" : ""}`}
        title={linked ? `${linked.name}${modified ? ` ${te.presetModificat}` : ""}` : te.presetHint}
        onClick={(e) => {
          if (open) return setOpen(null)
          const r = e.currentTarget.getBoundingClientRect()
          // 240 px: l'amplada del menú (que no surti per la dreta)
          setOpen({ top: r.bottom + 2, left: Math.max(4, Math.min(r.left, window.innerWidth - 244)) })
        }}
      >
        {label}
        {modified ? "*" : ""}
      </button>
      {open && (
        <div className="se-menu mx-preset-menu" style={{ top: open.top, left: open.left }}>
          <button type="button" onClick={run(saveNew)}>
            {te.presetDesaNou}
          </button>
          {linked && modified && (
            <button
              type="button"
              onClick={run(async () => {
                const n = linked.styles ?? 0
                if (!window.confirm(te.presetConfirmaActualitza(linked.name, n))) return
                await api.update(linked, def)
              })}
            >
              {te.presetActualitza(linked.name, linked.styles ?? 0)}
            </button>
          )}
          {linked && modified && (
            <button type="button" onClick={run(() => onChange(applyPreset(def, linked)))}>
              {te.presetTorna}
            </button>
          )}
          {linked && (
            <button type="button" onClick={run(() => onChange(unlinkPreset(def)))}>
              {te.presetDesenllaca}
            </button>
          )}
          {linked && (
            <button
              type="button"
              onClick={run(async () => {
                const name = window.prompt(te.presetPromptNom, linked.name)?.trim()
                if (name && name !== linked.name) await api.rename(linked, name.slice(0, 40))
              })}
            >
              {te.presetReanomena}
            </button>
          )}
          {linked && (
            <button
              type="button"
              onClick={run(async () => {
                if (!window.confirm(te.presetConfirmaEsborra(linked.name))) return
                if (await api.remove(linked)) onChange(unlinkPreset(def))
              })}
            >
              {te.presetEsborra}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
