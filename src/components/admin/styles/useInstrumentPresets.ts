"use client"
/**
 * Presets d'instrument a l'editor d'estils: la llista (es carrega un cop) i desar-ne un de nou,
 * actualitzar-lo (el servidor reescriu els estils enllaçats), reanomenar-lo i esborrar-lo.
 */

import { useCallback, useEffect, useState } from "react"
import { getT } from "@/lib/i18n"
import { useToastStore } from "@/hooks/useToasts"
import { presetFromTrack, type InstrumentPreset } from "@/lib/player/instrumentPresets"
import type { TrackDef, TrackId } from "@/lib/player/styleModel"

export interface PresetsApi {
  presets: InstrumentPreset[]
  /** Torna a carregar la llista (p. ex. després de desar l'estil: canvien els recomptes). */
  reload: () => Promise<void>
  create: (name: string, track: TrackId, def: TrackDef) => Promise<InstrumentPreset | null>
  update: (preset: InstrumentPreset, def: TrackDef) => Promise<boolean>
  rename: (preset: InstrumentPreset, name: string) => Promise<boolean>
  remove: (preset: InstrumentPreset) => Promise<boolean>
}

export function useInstrumentPresets(): PresetsApi {
  const te = getT().admin.styles.editor
  const [presets, setPresets] = useState<InstrumentPreset[]>([])

  const reload = useCallback(async () => {
    const res = await fetch("/api/admin/instrument-presets", { cache: "no-store" }).catch(() => null)
    if (!res?.ok) return
    const data = (await res.json()) as { presets: InstrumentPreset[] }
    setPresets(data.presets)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const fail = useCallback(() => {
    useToastStore.getState().show(te.presetError, { type: "error" })
    return false
  }, [te])

  const create = useCallback(
    async (name: string, track: TrackId, def: TrackDef) => {
      const res = await fetch("/api/admin/instrument-presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, track, def: presetFromTrack(track, def) }),
      }).catch(() => null)
      if (!res?.ok) {
        fail()
        return null
      }
      const { preset } = (await res.json()) as { preset: InstrumentPreset }
      useToastStore.getState().show(te.toastPresetDesat(preset.name))
      await reload()
      return preset
    },
    [fail, reload, te],
  )

  const put = useCallback(
    async (preset: InstrumentPreset, body: { name?: string; def?: TrackDef }) => {
      const res = await fetch(`/api/admin/instrument-presets/${preset.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, ...(body.def ? { def: presetFromTrack(preset.track, body.def) } : {}) }),
      }).catch(() => null)
      if (!res?.ok) return fail()
      const data = (await res.json()) as { styles: number }
      if (body.def) useToastStore.getState().show(te.toastPresetActualitzat(data.styles))
      await reload()
      return true
    },
    [fail, reload, te],
  )

  const update = useCallback((preset: InstrumentPreset, def: TrackDef) => put(preset, { def }), [put])
  const rename = useCallback((preset: InstrumentPreset, name: string) => put(preset, { name }), [put])

  const remove = useCallback(
    async (preset: InstrumentPreset) => {
      const res = await fetch(`/api/admin/instrument-presets/${preset.id}`, { method: "DELETE" }).catch(() => null)
      if (!res?.ok) return fail()
      useToastStore.getState().show(te.toastPresetEsborrat)
      await reload()
      return true
    },
    [fail, reload, te],
  )

  return { presets, reload, create, update, rename, remove }
}
