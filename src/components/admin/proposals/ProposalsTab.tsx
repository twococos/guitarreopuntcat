"use client"
import { useCallback, useEffect, useRef, useState } from "react"
import { getT } from "@/lib/i18n"
import { useToastStore } from "@/hooks/useToasts"
import { MATCH_BATCH_MAX, type NewProposal } from "@/lib/schemas/proposal"
import { proposalFromTrack } from "@/lib/proposals/fromTrack"
import type { SpotifyTrack } from "@/lib/spotify/url"
import { youtubeVideoId } from "@/lib/youtube"
import { SpotifyImportBar } from "./SpotifyImportBar"
import { ProposalList, type ApproveOptions } from "./ProposalList"
import { isSafe } from "./safe"
import type { AdminProposal, CreateResult, ImportSource, ProposalStatus } from "./types"

type StatusFilter = ProposalStatus | "all"

type ApproveResult = { id: number; status: "queued"; job_id: number } | { id: number; status: "error"; error: string }

/** "url, títol, artista[, idioma]" per línia. Les línies sense títol o artista no valen. */
function parseLines(text: string): { proposals: NewProposal[]; invalid: number } {
  const proposals: NewProposal[] = []
  let invalid = 0
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [url, title, artist, language] = line.split(",").map((p) => p.trim())
    if (!url || !youtubeVideoId(url) || !title || !artist) {
      invalid++
      continue
    }
    proposals.push({ youtube_url: url, title, artist, ...(language ? { language } : {}) })
  }
  return { proposals, invalid }
}

/**
 * Pestanya «Propostes» de l'admin. A dalt, per afegir-ne (Spotify o enllaços de
 * YouTube); a sota, les propostes (dels usuaris i de l'admin), amb el vídeo que
 * proposa el servidor i les alternatives. «Encua» les aprova: el transcriptor les
 * prepara i les publica.
 */
export function ProposalsTab({ onGoToQueue, onChange }: { onGoToQueue: () => void; onChange: () => void }) {
  const t = getT()
  const ti = t.admin.proposalsTab
  const toast = useToastStore.getState().show

  const [filter, setFilter] = useState<StatusFilter>("pending")
  const [rows, setRows] = useState<AdminProposal[]>([])
  const [loaded, setLoaded] = useState(false)
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [matching, setMatching] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [lines, setLines] = useState("")
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  // Propostes ja buscades en aquesta visita (encara que YouTube no hagi respost)
  const triedRef = useRef<Set<number>>(new Set())
  // Propostes que ja s'han marcat (o no) automàticament: no es tornen a tocar
  const autoRef = useRef<Set<number>>(new Set())
  const matchingRef = useRef(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/proposals?status=${filter}`)
      if (!res.ok) throw new Error()
      setRows(((await res.json()) as { proposals: AdminProposal[] }).proposals)
    } catch {
      toast(t.admin.toasts.errorCarregar, { type: "error" })
    } finally {
      setLoaded(true)
    }
  }, [filter, toast, t.admin.toasts.errorCarregar])

  useEffect(() => {
    setLoaded(false)
    void load()
  }, [load])

  // Marca automàticament les segures, un sol cop per proposta
  useEffect(() => {
    if (filter !== "pending") return
    const add: number[] = []
    for (const r of rows) {
      const ready = r.match !== null || (r.youtube_url !== null && !matching.has(r.id))
      if (!ready || autoRef.current.has(r.id)) continue
      autoRef.current.add(r.id)
      if (isSafe(r)) add.push(r.id)
    }
    if (add.length > 0) setChecked((prev) => new Set([...prev, ...add]))
  }, [rows, matching, filter])

  // Cerca dels vídeos: lots petits en sèrie, perquè la llista es vagi omplint
  useEffect(() => {
    if (filter !== "pending" || matchingRef.current) return
    const batch = rows
      .filter((r) => r.match === null && r.youtube_url === null && !triedRef.current.has(r.id))
      .slice(0, MATCH_BATCH_MAX)
    if (batch.length === 0) return
    matchingRef.current = true
    const ids = batch.map((r) => r.id)
    ids.forEach((id) => triedRef.current.add(id))
    setMatching(new Set(ids))
    ;(async () => {
      try {
        const res = await fetch("/api/admin/proposals/match", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids }),
        })
        if (res.ok) {
          const updated = new Map(
            ((await res.json()) as { proposals: AdminProposal[] }).proposals.map((p) => [p.id, p]),
          )
          setRows((prev) => prev.map((r) => updated.get(r.id) ?? r))
        }
      } catch {
        // Queden sense vídeo: «Torna-ho a provar» les torna a buscar
      } finally {
        matchingRef.current = false
        setMatching(new Set())
      }
    })()
  }, [rows, filter])

  // Toast + avís a dalt de la pestanya (amb un botó per anar a la cua si cal)
  function announce(text: string, isError: boolean) {
    toast(text, { type: isError ? "error" : "success", durationMs: 5000 })
    setNotice({ text, error: isError })
  }

  async function post(url: string, body: unknown): Promise<unknown> {
    setBusy(true)
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error()
      return (await res.json()) as unknown
    } catch {
      toast(t.admin.toasts.errorAccio, { type: "error" })
      return null
    } finally {
      setBusy(false)
    }
  }

  async function addProposals(proposals: NewProposal[], extra?: string) {
    if (proposals.length === 0) return false
    const data = (await post("/api/admin/proposals", { proposals })) as { results: CreateResult[] } | null
    if (!data) return false
    const count = (s: CreateResult["status"]) => data.results.filter((r) => r.status === s).length
    announce(ti.afegides(count("created"), count("exists"), count("pending"), count("queued")) + (extra ?? ""), false)
    if (filter !== "pending") setFilter("pending")
    else await load()
    onChange()
    return true
  }

  function addTracks(tracks: SpotifyTrack[], source: ImportSource) {
    const proposals = tracks.filter((tr) => tr.artists.length > 0).map(proposalFromTrack)
    void addProposals(proposals, source.truncated ? ` ${ti.retallada}` : undefined)
  }

  async function handleAddLines() {
    const { proposals, invalid } = parseLines(lines)
    if (invalid > 0) toast(ti.liniesInvalides(invalid), { type: "error" })
    if (await addProposals(proposals)) {
      if (invalid === 0) setLines("")
    }
  }

  async function approve(opts: ApproveOptions) {
    const ids = rows.filter((r) => checked.has(r.id) && r.youtube_url).map((r) => r.id)
    if (ids.length === 0) return
    const data = (await post("/api/admin/proposals/approve", { ids, ...opts })) as { results: ApproveResult[] } | null
    if (!data) return
    const queued = data.results.filter((r) => r.status === "queued").length
    const errors = data.results.length - queued
    setChecked((prev) => new Set([...prev].filter((id) => !ids.includes(id))))
    announce(errors > 0 ? ti.encuadesAmbErrors(queued, errors) : ti.encuades(queued), errors > 0)
    await load()
    onChange()
  }

  async function discard(ids: number[]) {
    if (ids.length === 0) return
    if (!(await post("/api/admin/proposals/discard", { ids }))) return
    setChecked((prev) => new Set([...prev].filter((id) => !ids.includes(id))))
    await load()
    onChange()
  }

  async function patch(id: number, body: unknown): Promise<boolean> {
    try {
      const res = await fetch(`/api/admin/proposals/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error()
      return true
    } catch {
      toast(t.admin.toasts.errorAccio, { type: "error" })
      return false
    }
  }

  async function setVideo(id: number, videoId: string) {
    const youtube_url = `https://www.youtube.com/watch?v=${videoId}`
    if (!(await patch(id, { action: "video", youtube_url }))) return
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, youtube_url, error: null } : r)))
    setChecked((prev) => new Set([...prev, id]))
  }

  async function reject(id: number, notes: string) {
    if (!(await patch(id, { action: "reject", notes }))) return
    setChecked((prev) => new Set([...prev].filter((x) => x !== id)))
    await load()
    onChange()
  }

  function retry(id: number) {
    triedRef.current.delete(id)
    autoRef.current.delete(id)
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, match: null } : r)))
  }

  function toggle(id: number, on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  return (
    <div className="transcriptions-tab import-tab">
      {notice && (
        <div className={`import-notice ${notice.error ? "is-error" : ""}`}>
          <span>{notice.text}</span>
          <button className="btn-xs success" onClick={onGoToQueue}>
            {ti.veureCua}
          </button>
          <button className="btn-xs" onClick={() => setNotice(null)} aria-label={t.admin.transcriptionsTab.tancar}>
            ×
          </button>
        </div>
      )}

      <section className="transcriptions-section">
        <h3>{ti.spotifyTitol}</h3>
        <p className="transcriptions-hint">{ti.spotifyHint}</p>
        <SpotifyImportBar
          addedKeys={rows.filter((r) => r.status === "pending" && r.spotify_id).map((r) => r.spotify_id!)}
          onAdd={addTracks}
        />
      </section>

      <section className="transcriptions-section">
        <h3>{ti.manualTitol}</h3>
        <p className="transcriptions-hint">{ti.liniesHint}</p>
        <textarea
          className="transcriptions-textarea"
          rows={4}
          placeholder={ti.liniesPlaceholder}
          value={lines}
          onChange={(e) => setLines(e.target.value)}
          disabled={busy}
        />
        <div className="panel-toolbar">
          <button className="btn-xs success" onClick={handleAddLines} disabled={busy || !lines.trim()}>
            {ti.afegeixALaLlista}
          </button>
        </div>
      </section>

      <ProposalList
        rows={rows}
        loaded={loaded}
        filter={filter}
        onFilter={setFilter}
        checked={checked}
        matching={matching}
        busy={busy}
        onToggle={toggle}
        onCheckSafe={() => setChecked(new Set(rows.filter(isSafe).map((r) => r.id)))}
        onUncheckAll={() => setChecked(new Set())}
        onApprove={approve}
        onDiscard={discard}
        onReject={reject}
        onVideo={setVideo}
        onRetry={retry}
      />
    </div>
  )
}
