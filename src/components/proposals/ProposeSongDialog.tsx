"use client"
import { useState } from "react"
import Link from "next/link"
import { AdminDialog } from "@/components/admin/AdminDialog"
import { useToastStore } from "@/hooks/useToasts"
import { getT } from "@/lib/i18n"
import type { SpotifyTrack } from "@/lib/spotify/url"

type Outcome =
  | { status: "created"; id: number }
  | { status: "exists"; song_id: number }
  | { status: "pending"; id: number }
  | { status: "queued"; job_id: number }

type Notice = { text: string; songId?: number; error?: boolean }

function formatMs(ms: number): string {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/**
 * «Cançó que ja existeix»: l'usuari escriu el títol i l'artista, en tria el
 * resultat de Spotify i l'envia com a proposta. Un admin en revisarà el vídeo i,
 * si l'aprova, el transcriptor la prepararà i es publicarà sola.
 */
export function ProposeSongDialog({ onClose, onSent }: { onClose: () => void; onSent?: () => void }) {
  const t = getT()
  const tp = t.app.proposeSong
  const [title, setTitle] = useState("")
  const [artist, setArtist] = useState("")
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<SpotifyTrack[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)

  async function search() {
    const q = `${title.trim()} ${artist.trim()}`.trim()
    if (!title.trim() || searching) return
    setSearching(true)
    setNotice(null)
    setSelected(null)
    try {
      const res = await fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`)
      if (res.status === 429) {
        setNotice({ text: tp.massaCerques, error: true })
        return
      }
      if (!res.ok) throw new Error()
      const data = (await res.json()) as { configured: boolean; tracks: SpotifyTrack[] }
      if (!data.configured) {
        setNotice({ text: tp.noDisponible, error: true })
        setResults(null)
        return
      }
      setResults(data.tracks)
    } catch {
      setNotice({ text: tp.errorCerca, error: true })
    } finally {
      setSearching(false)
    }
  }

  async function send() {
    if (!selected || sending) return
    setSending(true)
    setNotice(null)
    try {
      const res = await fetch("/api/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spotify_id: selected }),
      })
      if (res.status === 429) {
        setNotice({ text: tp.massaPropostes, error: true })
        return
      }
      if (!res.ok) throw new Error()
      const outcome = (await res.json()) as Outcome
      if (outcome.status === "created") {
        useToastStore.getState().show(tp.enviada, { type: "success", durationMs: 5000 })
        onSent?.()
        onClose()
        return
      }
      if (outcome.status === "exists") setNotice({ text: tp.jaExisteix, songId: outcome.song_id })
      else if (outcome.status === "pending") setNotice({ text: tp.jaProposada })
      else setNotice({ text: tp.jaEnPreparacio })
    } catch {
      setNotice({ text: tp.errorEnviar, error: true })
    } finally {
      setSending(false)
    }
  }

  return (
    <AdminDialog
      title={tp.titol}
      description={tp.descripcio}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn-xs" onClick={onClose}>
            {t.common.accions.cancellar}
          </button>
          <button type="button" className="btn-xs success" onClick={() => void send()} disabled={!selected || sending}>
            {sending ? tp.enviant : tp.envia}
          </button>
        </>
      }
    >
      <form
        className="propose-song-form"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <label>
          <span>{tp.titolCanco}</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={200} />
        </label>
        <label>
          <span>{tp.artista}</span>
          <input type="text" value={artist} onChange={(e) => setArtist(e.target.value)} maxLength={200} />
        </label>
        <button type="submit" className="btn-xs" disabled={!title.trim() || searching}>
          {searching ? tp.cercant : tp.busca}
        </button>
      </form>

      {notice && (
        <p className={`propose-song-notice${notice.error ? " is-error" : ""}`}>
          {notice.text}
          {notice.songId !== undefined && (
            <>
              {" "}
              <Link href={`/songs/private/${notice.songId}`}>{tp.obreLaCanco}</Link>
            </>
          )}
        </p>
      )}

      {results && (
        <>
          <p className="propose-song-hint">{results.length > 0 ? tp.triaResultat : tp.capResultat}</p>
          <ul className="import-results propose-song-results" role="listbox">
            {results.map((r) => (
              <li key={r.spotify_id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={selected === r.spotify_id}
                  className={`import-result${selected === r.spotify_id ? " is-selected" : ""}`}
                  onClick={() => {
                    setSelected(r.spotify_id)
                    setNotice(null)
                  }}
                >
                  {r.image_url ? <img src={r.image_url} alt="" /> : <span className="import-cover-empty" />}
                  <span className="import-result-text">
                    <strong>{r.title}</strong>
                    <span>
                      {r.artists.join(", ")}
                      {r.album && ` · ${r.album}`}
                      {r.year && ` · ${r.year}`}
                    </span>
                  </span>
                  <span className="import-result-side">{formatMs(r.duration_ms)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </AdminDialog>
  )
}
