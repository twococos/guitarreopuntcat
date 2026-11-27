"use client"
import { useState } from "react"
import { getT } from "@/lib/i18n"
import { youtubeVideoId } from "@/lib/youtube"
import type { ScoredCandidate } from "@/lib/youtube/match"
import { chosenVideo } from "./safe"
import type { AdminProposal, ProposalStatus } from "./types"
import { formatSecondsClock } from "./format"

export interface ApproveOptions {
  language: string | null
  priority: boolean
}

type StatusFilter = ProposalStatus | "all"

interface Props {
  rows: AdminProposal[]
  loaded: boolean
  filter: StatusFilter
  onFilter: (f: StatusFilter) => void
  checked: Set<number>
  matching: Set<number>
  busy: boolean
  onToggle: (id: number, on: boolean) => void
  onCheckSafe: () => void
  onUncheckAll: () => void
  onApprove: (opts: ApproveOptions) => void
  onDiscard: (ids: number[]) => void
  onReject: (id: number, notes: string) => void
  onVideo: (id: number, videoId: string) => void
  onRetry: (id: number) => void
}

const LANGUAGES = ["ca", "es", "en", "fr", "it", "pt"]
const FILTERS: StatusFilter[] = ["pending", "approved", "rejected", "cancelled", "all"]

function jobLabel(status: string): string {
  const labels: Record<string, string> = getT().admin.transcriptionsTab.statusLabels
  return labels[status] ?? status
}

function deltaClass(delta: number | null): string {
  if (delta === null) return "is-bad"
  const d = Math.abs(delta)
  return d <= 3 ? "is-good" : d <= 10 ? "is-warn" : "is-bad"
}

/** Llista de propostes: les pendents, per revisar-ne el vídeo i encuar-les; la resta, d'historial. */
export function ProposalList(props: Props) {
  const { rows, loaded, filter, onFilter, checked, busy } = props
  const t = getT()
  const ti = t.admin.proposalsTab
  const [language, setLanguage] = useState<string>("")
  const [priority, setPriority] = useState(false)

  const pending = filter === "pending"
  const ready = rows.filter((r) => !props.matching.has(r.id) && (r.match !== null || r.youtube_url !== null))
  const searching = pending && props.matching.size > 0
  const checkedCount = rows.filter((r) => checked.has(r.id) && r.youtube_url).length
  const checkedIds = rows.filter((r) => checked.has(r.id)).map((r) => r.id)

  return (
    <section className="transcriptions-section">
      <div className="panel-toolbar">
        <h3>{ti.llistaTitol(rows.length)}</h3>
        <select value={filter} onChange={(e) => onFilter(e.target.value as StatusFilter)} aria-label={ti.filtre}>
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {ti.filtres[f]}
            </option>
          ))}
        </select>
        {searching && <span className="transcriptions-hint import-progress">{ti.progres(ready.length, rows.length)}</span>}
      </div>

      {!loaded ? (
        <p className="transcriptions-hint">{t.common.accions.carregant}</p>
      ) : rows.length === 0 ? (
        <p className="transcriptions-hint">{pending ? ti.capPendent : ti.capProposta}</p>
      ) : pending ? (
        <>
          <div className="panel-toolbar">
            <button className="btn-xs" onClick={props.onCheckSafe}>
              {ti.marcaBones}
            </button>
            <button className="btn-xs" onClick={props.onUncheckAll} disabled={checkedIds.length === 0}>
              {ti.desmarcaTotes}
            </button>
            <button
              className="btn-xs danger"
              disabled={busy || checkedIds.length === 0}
              onClick={() => confirm(ti.confirmDescarta(checkedIds.length)) && props.onDiscard(checkedIds)}
              title={ti.descartaTitle}
            >
              {ti.descartaN(checkedIds.length)}
            </button>
            <label className="import-option">
              {ti.idioma}
              <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="">{ti.idiomaAuto}</option>
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="import-option" title={ti.prioritatAltaTitle}>
              <input type="checkbox" checked={priority} onChange={(e) => setPriority(e.target.checked)} />
              {ti.prioritatAlta}
            </label>
            <button
              className="btn-xs success"
              disabled={busy || checkedCount === 0}
              onClick={() => props.onApprove({ language: language || null, priority })}
            >
              {ti.encuaN(checkedCount)}
            </button>
          </div>

          <table className="import-table">
            <thead>
              <tr>
                <th />
                <th>{ti.colCanco}</th>
                <th>{ti.colVideo}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <PendingRow key={r.id} row={r} {...props} />
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <table className="import-table">
          <thead>
            <tr>
              <th>{ti.colCanco}</th>
              <th>{ti.colEstat}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="import-row">
                <td>
                  <TrackCell row={r} />
                </td>
                <td>
                  <span className="badge badge-user">{ti.filtres[r.status]}</span>
                  {r.job && (
                    <div className="import-meta">
                      {ti.feina(r.job.id, jobLabel(r.job.status))}
                      {r.job.song_href && (
                        <>
                          {" · "}
                          <a href={r.job.song_href} target="_blank" rel="noreferrer">
                            {ti.obreLaCanco}
                          </a>
                        </>
                      )}
                    </div>
                  )}
                  {r.job?.error && <div className="transcriptions-error">{r.job.error}</div>}
                  {r.notes && <div className="import-meta">{ti.motiu(r.notes)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** Portada, títol, metadades i qui l'ha proposada. */
function TrackCell({ row }: { row: AdminProposal }) {
  const ti = getT().admin.proposalsTab
  const title = <strong>{row.title}</strong>
  return (
    <div className="import-track">
      {row.image_url ? <img src={row.image_url} alt="" /> : <span className="import-cover-empty" />}
      <div>
        {row.spotify_url ? (
          <a href={row.spotify_url} target="_blank" rel="noreferrer">
            {title}
          </a>
        ) : (
          title
        )}
        <div className="import-meta">
          {row.artist}
          {row.album && ` · ${row.album}`}
          {row.year && ` · ${row.year}`}
          {row.duration_s !== null && ` · ${formatSecondsClock(row.duration_s)}`}
        </div>
        <div className="import-meta">
          {row.source === "user" ? ti.proposadaPer(row.proposer_name ?? "—") : ti.afegidaPerAdmin}
        </div>
      </div>
    </div>
  )
}

function PendingRow({ row, checked, matching, onToggle, onDiscard, onReject, onVideo, onRetry }: Props & { row: AdminProposal }) {
  const t = getT()
  const ti = t.admin.proposalsTab
  const [expanded, setExpanded] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState("")
  const [pasted, setPasted] = useState("")
  const [pasteError, setPasteError] = useState(false)
  const { match, checks } = row
  const video = chosenVideo(row)
  const isMatching = matching.has(row.id)
  const candidate = match?.candidates.find((c) => c.video_id === video) ?? null
  const existingJob = video ? checks?.existing_jobs[video] : undefined

  function applyPasted() {
    const id = youtubeVideoId(pasted.trim())
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
      setPasteError(true)
      return
    }
    onVideo(row.id, id)
    setPasted("")
    setPasteError(false)
    setExpanded(false)
  }

  return (
    <>
      <tr className={`import-row ${checked.has(row.id) ? "is-checked" : ""}`}>
        <td>
          <input
            type="checkbox"
            checked={checked.has(row.id)}
            disabled={!video}
            onChange={(e) => onToggle(row.id, e.target.checked)}
          />
        </td>
        <td>
          <TrackCell row={row} />
          <div className="import-flags">
            {checks?.duplicate_song_id && (
              <a className="badge danger" href={`/app/admin?tab=songs&focus=${checks.duplicate_song_id}`}>
                {ti.jaExisteix}
              </a>
            )}
            {checks?.queued_job && <span className="badge badge-draft">{ti.jaALaCua}</span>}
            {row.error && <span className="transcriptions-error">{ti.errorEncuar(row.error)}</span>}
          </div>
        </td>
        <td>
          {isMatching || (match === null && !video) ? (
            <span className="transcriptions-hint">{ti.buscantVideo}</span>
          ) : video ? (
            <VideoCell videoId={video} title={candidate?.title ?? ti.videoTriatAMa} candidate={candidate ?? undefined} />
          ) : (
            <span className="transcriptions-error">{match?.youtube_error ? ti.errorYoutube : ti.senseVideo}</span>
          )}
          {existingJob && <div className="transcriptions-error">{ti.videoJaTeFeina(jobLabel(existingJob.status))}</div>}
        </td>
        <td className="td-actions">
          {!isMatching && (
            <button className="btn-xs" onClick={() => setExpanded((v) => !v)}>
              {expanded ? ti.amaga : ti.canvia}
            </button>
          )}
          {!isMatching && !video && (match === null || match.youtube_error) && (
            <button className="btn-xs" onClick={() => onRetry(row.id)}>
              {ti.tornaAProvar}
            </button>
          )}
          {row.source === "user" ? (
            <button className="btn-xs danger" onClick={() => setRejecting((v) => !v)}>
              {ti.rebutja}
            </button>
          ) : (
            <button
              className="btn-xs danger"
              onClick={() => onDiscard([row.id])}
              title={ti.treu}
              aria-label={ti.treu}
            >
              ×
            </button>
          )}
        </td>
      </tr>
      {rejecting && (
        <tr className="import-alternatives">
          <td />
          <td colSpan={3}>
            <div className="panel-toolbar import-paste">
              <input
                type="text"
                value={reason}
                placeholder={ti.motiuPlaceholder}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && onReject(row.id, reason.trim())}
                autoFocus
              />
              <button className="btn-xs danger" onClick={() => onReject(row.id, reason.trim())}>
                {ti.rebutjaLa}
              </button>
              <button className="btn-xs" onClick={() => setRejecting(false)}>
                {t.common.accions.cancellar}
              </button>
            </div>
          </td>
        </tr>
      )}
      {expanded && (
        <tr className="import-alternatives">
          <td />
          <td colSpan={3}>
            {match && match.candidates.length > 0 && (
              <ul>
                {match.candidates.map((c) => (
                  <li key={c.video_id}>
                    <label>
                      <input
                        type="radio"
                        name={`video-${row.id}`}
                        checked={video === c.video_id}
                        onChange={() => onVideo(row.id, c.video_id)}
                      />
                      <VideoCell videoId={c.video_id} title={c.title} candidate={c} />
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div className="panel-toolbar import-paste">
              <input
                type="text"
                value={pasted}
                placeholder={ti.enganxaVideo}
                onChange={(e) => {
                  setPasted(e.target.value)
                  setPasteError(false)
                }}
                onKeyDown={(e) => e.key === "Enter" && applyPasted()}
              />
              <button className="btn-xs" onClick={applyPasted} disabled={!pasted.trim()}>
                {ti.usa}
              </button>
              {pasteError && <span className="transcriptions-error">{ti.videoInvalid}</span>}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

function VideoCell({ videoId, title, candidate }: { videoId: string; title: string; candidate?: ScoredCandidate }) {
  const ti = getT().admin.proposalsTab
  const url = `https://www.youtube.com/watch?v=${videoId}`
  return (
    <div className="import-video">
      <a href={url} target="_blank" rel="noreferrer">
        <img src={`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`} alt="" loading="lazy" />
      </a>
      <div>
        <a href={url} target="_blank" rel="noreferrer">
          {title}
        </a>
        {candidate && (
          <div className="import-meta">
            {candidate.channel}
            {candidate.duration_s !== null && ` · ${formatSecondsClock(candidate.duration_s)}`}
          </div>
        )}
        {candidate && (
          <div className="import-flags">
            <span className={`import-delta ${deltaClass(candidate.delta_s)}`} title={ti.deltaTitle}>
              {candidate.delta_s === null ? "?" : ti.delta(candidate.delta_s)}
            </span>
            <span className={`import-confidence is-${candidate.confidence}`}>{ti.confianca[candidate.confidence]}</span>
            {candidate.topic && <span className="import-tag">{ti.topic}</span>}
            {candidate.official && <span className="import-tag">{ti.oficial}</span>}
            {candidate.other_version && (
              <span className="transcriptions-error">{ti.altraVersio(candidate.other_version)}</span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
