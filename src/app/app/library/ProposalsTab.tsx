"use client"
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useToastStore } from "@/hooks/useToasts"
import { IconPlus, IconRevoke } from "@/components/shared/Icons"
import { ProposeSongDialog } from "@/components/proposals/ProposeSongDialog"
import { getT } from "@/lib/i18n"

type ProposalStatus = "pending" | "approved" | "rejected" | "cancelled"

interface Proposal {
  id: number
  status: ProposalStatus
  title: string
  artist: string
  album: string | null
  year: number | null
  image_url: string | null
  notes: string | null
  created_at: string | null
  job: { id: number; status: string; error: string | null; song_href: string | null } | null
}

/** Estat que veu l'usuari: el de la proposta i, si s'ha aprovat, el de la transcripció. */
type Phase = "pending" | "queued" | "running" | "published" | "failed" | "rejected"

function phaseOf(p: Proposal): Phase {
  if (p.status === "rejected") return "rejected"
  if (p.status === "pending") return "pending"
  const job = p.job
  if (!job) return "failed"
  if (job.status === "done") return job.song_href ? "published" : "failed"
  if (job.status === "running") return "running"
  if (job.status === "queued") return "queued"
  return "failed"
}

const PHASE_CLASS: Record<Phase, string> = {
  pending: "status-pending",
  queued: "status-pending",
  running: "status-pending",
  published: "status-approved",
  failed: "status-rejected",
  rejected: "status-rejected",
}

/** Biblioteca › Propostes: les cançons que l'usuari ha proposat i com van. */
export function ProposalsTab() {
  const t = getT()
  const tp = t.app.library.proposalsTab
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [loaded, setLoaded] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch("/api/proposals")
    if (res.ok) setProposals(((await res.json()) as { proposals: Proposal[] }).proposals)
    setLoaded(true)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function handleCancel(p: Proposal) {
    if (!confirm(tp.confirmCancellar(p.title))) return
    const res = await fetch(`/api/proposals/${p.id}/cancel`, { method: "POST" })
    if (!res.ok) {
      useToastStore.getState().show(tp.toastErrorCancellar, { type: "error" })
      return
    }
    useToastStore.getState().show(tp.toastPropostaCancellada)
    await load()
  }

  return (
    <div id="library-proposals">
      <div className="library-proposals-head">
        <p>{tp.explicacio}</p>
        <button type="button" className="library-empty-btn" onClick={() => setDialogOpen(true)}>
          <IconPlus /> {tp.ferUnaProposta}
        </button>
      </div>

      <ul className="library-cards">
        {proposals.map((p) => {
          const phase = phaseOf(p)
          return (
            <li key={p.id} className="library-card proposal-card">
              {p.image_url ? <img src={p.image_url} alt="" /> : <span className="import-cover-empty" />}
              <div className="proposal-card-body">
                <div className="library-card-title">{p.title}</div>
                <div className="library-card-meta">
                  {p.artist}
                  {p.album && ` · ${p.album}`}
                  {p.year && ` · ${p.year}`}
                  {p.created_at && ` · ${new Date(p.created_at.replace(" ", "T") + "Z").toLocaleDateString("ca-ES")}`}
                  <span className={`library-status ${PHASE_CLASS[phase]}`}>{tp.estats[phase]}</span>
                </div>
                <p className="proposal-card-info">
                  {tp.explicacions[phase]}
                  {phase === "published" && p.job?.song_href && (
                    <>
                      {" "}
                      <Link href={p.job.song_href}>{tp.obreLaCanco}</Link>
                    </>
                  )}
                </p>
                {phase === "rejected" && p.notes && (
                  <p className="proposal-card-info">
                    <strong>{tp.motiu}</strong> {p.notes}
                  </p>
                )}
              </div>
              {phase === "pending" && (
                <button
                  type="button"
                  className="library-action library-action-danger"
                  onClick={() => void handleCancel(p)}
                >
                  <IconRevoke /> {tp.cancellar}
                </button>
              )}
            </li>
          )
        })}
      </ul>

      {loaded && proposals.length === 0 && (
        <div className="library-empty">
          <p>{tp.buit}</p>
        </div>
      )}

      {dialogOpen && <ProposeSongDialog onClose={() => setDialogOpen(false)} onSent={() => void load()} />}
    </div>
  )
}
