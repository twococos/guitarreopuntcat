"use client"
import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useUiStore } from "@/hooks/useUi"
import { getT } from "@/lib/i18n"
import { ProposeSongDialog } from "@/components/proposals/ProposeSongDialog"

/**
 * «+ Nova cançó»: un menú amb dues opcions. «Cançó que ja existeix» la proposa
 * (només metadades: la preparen l'admin i el transcriptor) i «Cançó privada»
 * obre l'editor, on es desa com a privada. Sense sessió, demana iniciar-la.
 */
export function NewSongButton() {
  const t = getT()
  const tb = t.app.songbook.newSongButton
  const router = useRouter()
  const { data: session, status } = useSession()
  const setProposeLogin = useUiStore((s) => s.setProposeLogin)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  // Clic fora o Esc tanquen el menú
  useEffect(() => {
    if (!menuOpen) return
    function onDown(e: PointerEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false)
    }
    document.addEventListener("pointerdown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [menuOpen])

  if (status === "loading") return null

  const user = session?.user?.active ? session.user : null

  if (!user) {
    return (
      <button id="btn-new-song" className="btn-new-song" onClick={() => setProposeLogin(true)}>
        {tb.proposaUnaCanco}
      </button>
    )
  }

  return (
    <div className="new-song-menu-wrap" ref={boxRef}>
      <button
        id="btn-new-song"
        className="btn-new-song"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}
      >
        {tb.novaCanco}
      </button>
      {menuOpen && (
        <div className="new-song-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false)
              setDialogOpen(true)
            }}
          >
            <strong>{tb.existent}</strong>
            <span>{tb.existentHint}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false)
              router.push("/app/editor")
            }}
          >
            <strong>{tb.privada}</strong>
            <span>{tb.privadaHint}</span>
          </button>
        </div>
      )}
      {dialogOpen && <ProposeSongDialog onClose={() => setDialogOpen(false)} />}
    </div>
  )
}
