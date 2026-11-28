"use client"
/**
 * Pestanya «Estils» de l'admin: els estils d'acompanyament del reproductor (els base i els nous).
 * Crear, duplicar, esborrar o restaurar, mostrar o amagar al públic (els nous); «Edita» obre
 * l'editor (/app/admin/styles/[id]).
 */

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { getT } from "@/lib/i18n"
import { useToastStore } from "@/hooks/useToasts"
import { IconCopy, IconEdit, IconPlus, IconRotateCcw, IconTrash } from "@/components/shared/Icons"

interface StyleRow {
  id: string
  name: string
  builtin: boolean
  modified: boolean
  enabled: boolean
  tracks: string[]
  updated_at: string | null
  songs: number
}

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** Proposta d'identificador a partir del nom. */
function slugOf(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
}

export function StylesTab() {
  const t = getT()
  const ts = t.admin.styles
  const router = useRouter()
  const [rows, setRows] = useState<StyleRow[] | null>(null)

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/styles")
    if (!res.ok) {
      useToastStore.getState().show(t.admin.toasts.errorCarregar, { type: "error" })
      return
    }
    const data = (await res.json()) as { styles: StyleRow[] }
    setRows(data.styles)
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  async function create(from?: StyleRow) {
    const name = window.prompt(ts.promptNom, from ? `${from.name} (2)` : "")?.trim()
    if (!name) return
    const id = window.prompt(ts.promptId, slugOf(name))?.trim()
    if (!id) return
    if (!ID_RE.test(id) || id.length < 2 || id.length > 40) {
      useToastStore.getState().show(ts.idInvalid, { type: "error" })
      return
    }
    const res = await fetch("/api/admin/styles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, name, from: from?.id }),
    })
    if (!res.ok) {
      const msg = res.status === 409 ? ts.errorJaExisteix : t.admin.toasts.errorAccio
      useToastStore.getState().show(msg, { type: "error" })
      return
    }
    useToastStore.getState().show(ts.toastCreat)
    router.push(`/app/admin/styles/${id}`)
  }

  async function remove(row: StyleRow) {
    const ok = row.builtin ? window.confirm(ts.confirmRestaura(row.name)) : window.confirm(ts.confirmEsborra(row.name, row.songs))
    if (!ok) return
    const res = await fetch(`/api/admin/styles/${row.id}`, { method: "DELETE" })
    if (!res.ok) {
      useToastStore.getState().show(t.admin.toasts.errorAccio, { type: "error" })
      return
    }
    useToastStore.getState().show(row.builtin ? ts.toastRestaurat : ts.toastEsborrat)
    await load()
  }

  async function toggleEnabled(row: StyleRow) {
    const enabled = !row.enabled
    setRows((rs) => rs?.map((r) => (r.id === row.id ? { ...r, enabled } : r)) ?? null)
    const res = await fetch(`/api/admin/styles/${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    })
    if (!res.ok) {
      useToastStore.getState().show(t.admin.toasts.errorAccio, { type: "error" })
      await load()
      return
    }
    useToastStore.getState().show(enabled ? ts.toastVisible : ts.toastOcult)
  }

  const trackNames = ts.editor.pistes

  return (
    <>
      <div className="panel-toolbar styles-toolbar">
        <p className="styles-intro">{ts.intro}</p>
        <button type="button" className="btn-primary" onClick={() => void create()}>
          <IconPlus /> {ts.nou}
        </button>
      </div>
      <table className="styles-table">
        <thead>
          <tr>
            <th>{ts.colNom}</th>
            <th>{ts.colId}</th>
            <th>{ts.colTipus}</th>
            <th>{ts.colInstruments}</th>
            <th>{ts.colCancons}</th>
            <th title={ts.publicHint}>{ts.colPublic}</th>
            <th>{ts.colActualitzat}</th>
            <th>{ts.colAccions}</th>
          </tr>
        </thead>
        <tbody>
          {rows?.length === 0 && (
            <tr>
              <td colSpan={8} className="styles-empty">
                {ts.capEstil}
              </td>
            </tr>
          )}
          {rows?.map((r) => (
            <tr key={r.id}>
              <td>
                <Link href={`/app/admin/styles/${r.id}`} className="admin-song-title">
                  {r.name}
                </Link>
              </td>
              <td>
                <code className="styles-id">{r.id}</code>
              </td>
              <td>
                {r.builtin ? (
                  <span className="badge badge-user">
                    {ts.base}
                    {r.modified ? ` · ${ts.modificat}` : ""}
                  </span>
                ) : (
                  <span className="badge badge-public">{ts.nouTag}</span>
                )}
              </td>
              <td className="styles-tracks">{r.tracks.map((k) => trackNames[k] ?? k).join(" · ")}</td>
              <td style={{ textAlign: "center" }}>{r.songs || "—"}</td>
              <td style={{ textAlign: "center" }}>
                {r.builtin ? (
                  <span className="styles-date">{ts.sempre}</span>
                ) : (
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    title={ts.publicHint}
                    aria-label={`${ts.colPublic}: ${r.name}`}
                    onChange={() => void toggleEnabled(r)}
                  />
                )}
              </td>
              <td className="styles-date">{r.updated_at ? new Date(`${r.updated_at}Z`).toLocaleDateString("ca-ES") : "—"}</td>
              <td className="td-actions">
                <Link href={`/app/admin/styles/${r.id}`} className="btn-xs">
                  <IconEdit /> {ts.edita}
                </Link>
                <button type="button" className="btn-xs" onClick={() => void create(r)}>
                  <IconCopy /> {ts.duplica}
                </button>
                {r.builtin ? (
                  r.modified && (
                    <button type="button" className="btn-xs" onClick={() => void remove(r)}>
                      <IconRotateCcw /> {ts.restaura}
                    </button>
                  )
                ) : (
                  <button type="button" className="btn-xs danger" onClick={() => void remove(r)}>
                    <IconTrash /> {ts.esborra}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
