"use client"
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { getT } from "@/lib/i18n"
import { UserWidget } from "@/components/UserWidget"
import {
  WysiwygEditor,
  type WysiwygEditorHandle,
} from "@/components/editor/WysiwygEditor"
import {
  SongHeader,
  type SongMetadata,
  YOUTUBE_URL_REGEX,
  SPOTIFY_URL_REGEX,
} from "@/components/editor/SongHeader"
import { youtubeVideoId } from "@/lib/youtube"
import { EditorToolbar } from "@/components/editor/EditorToolbar"
import { ConfirmToast } from "@/components/editor/ConfirmToast"
import { IconPencil } from "@/components/shared/Icons"
import { useEditorHistory } from "@/hooks/useEditorHistory"
import { useToastStore } from "@/hooks/useToasts"

const DRAFT_KEY = "editor_draft"

interface DraftData {
  title?: string
  artist?: string
  key?: string
  capo?: number
  language?: string
  tags?: string
  content?: string
  album?: string
  year?: number | null
  youtubeUrl?: string
  spotifyUrl?: string
}

const DEFAULT_META: SongMetadata = {
  title: "",
  artist: "",
  key: "",
  capo: 0,
  language: "ca",
  tags: "",
  album: "",
  year: null,
  youtubeUrl: "",
  spotifyUrl: "",
}

/**
 * Accions de desat. Quines s'ofereixen depèn de la cançó (vegeu `saveActions`
 * més avall). Les cançons públiques noves entren totes per les propostes i el
 * transcriptor: des d'aquí només se'n creen de privades.
 *   savePrivate      nova → privada pròpia
 *   update           ?id= → PUT (admin, o propietari d'una privada)
 *   saveArrangement  ?id= d'una pública → còpia privada amb l'original
 */
type SaveAction = "savePrivate" | "update" | "saveArrangement"

type ConfirmState = { kind: "reset" } | { kind: "save"; action: SaveAction }

/** Dades de la cançó carregada en mode `?id=` que decideixen els botons. */
interface EditInfo {
  kind: "public" | "private" | "arrangement"
  ownerId: number | null
  originalSongId: number | null
  originalTitle: string | null
  publicHref: string | null
}

interface LoadedSong {
  title: string
  artist: string
  key: string
  capo: number
  language: string
  tags: string
  content: string
  album: string | null
  year: number | null
  youtube_url: string | null
  spotify_url: string | null
  kind?: EditInfo["kind"]
  owner_id?: number | null
  original_song_id?: number | null
  artist_slug?: string | null
  song_slug?: string | null
}

// `useSearchParams` obliga a renderitzar al client. Next no pot prerenderitzar
// aquest arbre estàticament, així que el contingut va dins d'un <Suspense> amb
// el mateix estat de càrrega que s'usa mentre la sessió es resol.
export default function EditorPage() {
  const t = getT()
  return (
    <Suspense
      fallback={
        <div id="editor-loading" aria-busy="true" style={{ padding: "2rem" }}>
          {t.editor.page.carregant}
        </div>
      }
    >
      <EditorPageContent />
    </Suspense>
  )
}

function EditorPageContent() {
  const t = getT()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { data: session, status } = useSession()

  const editId = searchParams.get("id")
  const isEdit = !!editId

  const isAdmin = session?.user?.role === "admin"
  const myId = session?.user?.id ? Number(session.user.id) : null

  const editor = useEditorHistory("")
  const editorRef = useRef<WysiwygEditorHandle>(null)

  const [meta, setMeta] = useState<SongMetadata>(DEFAULT_META)
  const [editInfo, setEditInfo] = useState<EditInfo | null>(null)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [saving, setSaving] = useState(false)

  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Auth gate
  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/")
    }
  }, [status, router])

  // Carrega la cançó (mode ?id=) o restaura l'esborrany (cançó nova)
  useEffect(() => {
    if (status !== "authenticated") return

    if (isEdit && editId) {
      fetch(`/api/songs/${editId}`)
        .then((res) => {
          if (!res.ok) throw new Error()
          return res.json() as Promise<LoadedSong>
        })
        .then(async (song) => {
          let originalTitle: string | null = null
          if (song.original_song_id) {
            const o = await fetch(`/api/songs/${song.original_song_id}`).catch(() => null)
            if (o?.ok) originalTitle = ((await o.json()) as { title: string }).title
          }
          setEditInfo({
            kind: song.kind ?? "public",
            ownerId: song.owner_id ?? null,
            originalSongId: song.original_song_id ?? null,
            originalTitle,
            publicHref:
              song.kind === "public" && song.artist_slug && song.song_slug
                ? `/songs/${song.artist_slug}/${song.song_slug}`
                : null,
          })
          setMeta({
            title: song.title,
            artist: song.artist,
            key: song.key,
            capo: song.capo ?? 0,
            language: song.language ?? "ca",
            tags: song.tags ?? "",
            album: song.album ?? "",
            year: song.year,
            youtubeUrl: song.youtube_url ?? "",
            spotifyUrl: song.spotify_url ?? "",
          })
          editor.reset(song.content)
        })
        .catch(() => {
          useToastStore.getState().show(t.editor.toasts.noSHaPogutCarregarCanco, {
            type: "error",
          })
          router.replace("/app")
        })
    } else if (typeof window !== "undefined") {
      // Restaura l'esborrany
      const raw = sessionStorage.getItem(DRAFT_KEY)
      if (raw) {
        try {
          const d = JSON.parse(raw) as DraftData
          setMeta({
            title: d.title ?? "",
            artist: d.artist ?? "",
            key: d.key ?? "",
            capo: d.capo ?? 0,
            language: d.language ?? "ca",
            tags: d.tags ?? "",
            album: d.album ?? "",
            year: d.year ?? null,
            youtubeUrl: d.youtubeUrl ?? "",
            spotifyUrl: d.spotifyUrl ?? "",
          })
          if (d.content) {
            editor.reset(d.content)
          }
        } catch {
          // ignore malformed draft
        }
      }
    }
    // editor.reset is stable (useCallback), isEdit and editId are derived from URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, isEdit, editId])

  // ?line=N (des de la pestanya Errors de l'admin): un cop carregada la cançó,
  // porta la línia N a la vista i la ressalta un moment.
  const focusLineRaw = searchParams.get("line")
  const focusLineDone = useRef(false)
  useEffect(() => {
    if (focusLineDone.current || focusLineRaw === null || !editor.value) return
    const line = Number(focusLineRaw)
    if (!Number.isInteger(line) || line < 0) return
    focusLineDone.current = true
    // Al frame següent: el DOM de l'editor ja reflecteix el content
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`.wysiwyg-editor [data-block-idx="${line}"]`)
      if (!el) return
      el.scrollIntoView({ block: "center" })
      el.classList.add("wysiwyg-block-focus")
      window.setTimeout(() => el.classList.remove("wysiwyg-block-focus"), 4000)
    })
  }, [focusLineRaw, editor.value])

  // Auto-save draft (create mode only) with debounce
  useEffect(() => {
    if (isEdit) return
    if (typeof window === "undefined") return

    if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
    draftTimerRef.current = setTimeout(() => {
      const draft: DraftData = {
        title: meta.title,
        artist: meta.artist,
        key: meta.key,
        capo: meta.capo,
        language: meta.language,
        tags: meta.tags,
        content: editor.value,
        album: meta.album,
        year: meta.year,
        youtubeUrl: meta.youtubeUrl,
        spotifyUrl: meta.spotifyUrl,
      }
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
    }, 250)

    return () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
    }
  }, [isEdit, meta, editor.value])

  // Reset complet de l'editor (després de desar o per acció manual)
  const resetEditor = useCallback(() => {
    setMeta(DEFAULT_META)
    editor.reset("")
    if (typeof window !== "undefined") {
      sessionStorage.removeItem(DRAFT_KEY)
    }
  }, [editor])

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
    }
  }, [])

  // On tornar després de desar o descartar en mode `?id=`
  const editBackHref = !editInfo
    ? "/app"
    : editInfo.ownerId !== null && editInfo.ownerId === myId
      ? "/app/library?tab=songs"
      : isAdmin
        ? "/app/admin?tab=songs"
        : (editInfo.publicHref ?? "/app")

  // Lògica de desat (sense validació: ja la fa requestSave)
  const doSave = useCallback(async (action: SaveAction) => {
    const body = {
      title: meta.title.trim(),
      artist: meta.artist.trim(),
      key: meta.key,
      capo: meta.capo,
      content: editor.value.trim(),
      language: meta.language,
      tags: meta.tags.trim(),
      album: meta.album.trim() || null,
      year: meta.year,
      youtubeUrl: meta.youtubeUrl.trim() || null,
      spotifyUrl: meta.spotifyUrl.trim() || null,
    }

    const send = (url: string, method: "POST" | "PUT", payload: object) =>
      fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((res) => {
        if (!res.ok) throw new Error()
        return res.json() as Promise<{ id?: number }>
      })
    const toast = (msg: string) => useToastStore.getState().show(msg, { type: "success" })

    try {
      switch (action) {
        case "update":
          await send(`/api/songs/${editId}`, "PUT", body)
          toast(t.editor.toasts.cancoActualitzada)
          router.push(editBackHref)
          return
        case "saveArrangement": {
          const res = await send(`/api/songs/${editId}/arrangement`, "POST", body)
          toast(t.editor.toasts.arranjamentDesat)
          router.push(isAdmin ? `/app/admin?tab=songs&focus=${res.id}` : "/app/library?tab=songs")
          return
        }
        case "savePrivate":
          await send("/api/songs", "POST", { ...body, visibility: "private" })
          resetEditor()
          toast(t.editor.toasts.privadaDesada)
          return
      }
    } catch {
      useToastStore.getState().show(t.editor.toasts.errorGuardar, { type: "error" })
    }
  }, [meta, editor.value, editId, isAdmin, resetEditor, router, editBackHref])

  // Botons de desat segons la cançó carregada
  const saveActions = useMemo((): { primary: SaveAction; secondary: SaveAction | null } => {
    if (isEdit) {
      if (editInfo?.kind === "public") {
        return isAdmin
          ? { primary: "update", secondary: "saveArrangement" }
          : { primary: "saveArrangement", secondary: null }
      }
      return { primary: "update", secondary: null }
    }
    return { primary: "savePrivate", secondary: null }
  }, [isEdit, editInfo, isAdmin])

  // ── Handlers de toolbar ──────────────────────────────────────

  function handleToolbarReset() {
    setConfirm({ kind: "reset" })
  }

  function requestSave(action: SaveAction) {
    // Validació prèvia abans d'obrir el toast de confirmació
    if (
      !meta.title.trim() ||
      !meta.artist.trim() ||
      !editor.value.trim()
    ) {
      useToastStore
        .getState()
        .show(t.editor.toasts.titolArtistaContingutObligatoris, { type: "error" })
      return
    }
    // Validació de format dels links (si s'han omplert)
    const yt = meta.youtubeUrl.trim()
    const sp = meta.spotifyUrl.trim()
    if (yt && !YOUTUBE_URL_REGEX.test(yt)) {
      useToastStore.getState().show(t.editor.toasts.youtubeNoValid, { type: "error" })
      return
    }
    if (sp && !SPOTIFY_URL_REGEX.test(sp)) {
      useToastStore.getState().show(t.editor.toasts.spotifyNoValid, { type: "error" })
      return
    }
    setConfirm({ kind: "save", action })
  }

  function handleToolbarInsertSection() {
    editorRef.current?.openSectionMenuAtCursor()
  }

  function handleToolbarInsertChord() {
    editorRef.current?.openChordMenuAtCursor()
  }

  // ── Handlers del ConfirmToast ────────────────────────────────

  async function handleConfirmConfirm() {
    if (confirm?.kind === "reset") {
      if (isEdit) {
        // En mode edit, "Descartar canvis" → tornar enrere sense desar res.
        setConfirm(null)
        router.push(editBackHref)
        return
      }
      resetEditor()
      setConfirm(null)
      useToastStore.getState().show(t.editor.toasts.progresEsborrat)
      return
    }
    if (confirm?.kind === "save") {
      setSaving(true)
      try {
        await doSave(confirm.action)
      } finally {
        setSaving(false)
        setConfirm(null)
      }
      return
    }
    setConfirm(null)
  }

  function handleConfirmCancel() {
    setConfirm(null)
  }

  // ── Derive titles and button text ────────────────────────────

  const sb = t.editor.page.saveButtons
  const ACTION_LABELS: Record<SaveAction, string> = {
    savePrivate: sb.desarPrivada,
    update: editInfo?.kind === "public" && isAdmin ? sb.modificarCanco : sb.desar,
    saveArrangement: isAdmin ? sb.desarArranjament : sb.desarVersioPropia,
  }
  const ct = t.editor.confirmToast
  const ACTION_CONFIRMS: Record<SaveAction, { missatge: string; accio: string }> = {
    savePrivate: ct.desarPrivada,
    update: editInfo?.kind === "public" ? ct.actualitzarCanco : ct.desarCanvisPrivada,
    saveArrangement: ct.desarArranjament,
  }

  let pageTitle: string
  let pageSubtitle: string

  if (isEdit && editInfo?.kind === "public" && !isAdmin) {
    pageTitle = t.editor.page.titols.versioPropiaTitol
    pageSubtitle = t.editor.page.titols.versioPropiaSubtitol
  } else if (isEdit) {
    pageTitle = t.editor.page.titols.editarCancoTitol
    pageSubtitle =
      editInfo?.kind === "arrangement"
        ? t.editor.page.titols.editarArranjamentSubtitol(editInfo.originalTitle ?? `#${editInfo.originalSongId}`)
        : editInfo?.kind === "private"
          ? t.editor.page.titols.editarPrivadaSubtitol
          : t.editor.page.titols.editarCancoSubtitol
  } else {
    pageTitle = t.editor.page.titols.novaCancoTitol
    pageSubtitle = t.editor.page.titols.novaCancoSubtitol
  }

  // Missatge i etiquetes del ConfirmToast segons l'acció
  let confirmMessage = ""
  let confirmActionLabel = ""
  let confirmVariant: "primary" | "danger" = "primary"
  if (confirm?.kind === "reset") {
    if (isEdit) {
      confirmMessage = t.editor.confirmToast.descartarCanvis.missatge
      confirmActionLabel = t.editor.confirmToast.descartarCanvis.accio
    } else {
      confirmMessage = t.editor.confirmToast.esborrarProgres.missatge
      confirmActionLabel = t.editor.confirmToast.esborrarProgres.accio
    }
    confirmVariant = "danger"
  } else if (confirm?.kind === "save") {
    confirmMessage = ACTION_CONFIRMS[confirm.action].missatge
    confirmActionLabel = ACTION_CONFIRMS[confirm.action].accio
    confirmVariant = "primary"
  }

  const placeholder = t.editor.page.placeholder

  let backHref: string
  let backLabel: string
  if (isEdit && editInfo) {
    backHref = editBackHref
    backLabel =
      editBackHref === "/app/library?tab=songs"
        ? t.editor.page.backLinks.lesMevesCancons
        : editBackHref === "/app/admin?tab=songs"
          ? t.editor.page.backLinks.panellCancons
          : t.editor.page.backLinks.canconer
  } else {
    backHref = "/app"
    backLabel = t.editor.page.backLinks.canconer
  }

  // ── Estats de càrrega / no autenticat ────────────────────────

  if (status === "loading") {
    return (
      <div id="editor-loading" aria-busy="true" style={{ padding: "2rem" }}>
        {t.editor.page.carregant}
      </div>
    )
  }

  if (status === "unauthenticated") {
    return null
  }

  return (
    <>
      <header>
        <a href={backHref} className="back-link">
          {backLabel}
        </a>
        <h1 id="editor-title"><IconPencil /> {pageTitle}</h1>
        <p className="subtitle" id="editor-subtitle">
          {pageSubtitle}
        </p>
        <div className="header-actions">
          <UserWidget />
        </div>
      </header>

      <main className="editor-page">
        <div className="editor-stack">
          <SongHeader value={meta} onChange={setMeta} />
          <EditorToolbar
            onInsertSection={handleToolbarInsertSection}
            onInsertChord={handleToolbarInsertChord}
            onUndo={editor.undo}
            onRedo={editor.redo}
            canUndo={editor.canUndo}
            canRedo={editor.canRedo}
            saveLabel={ACTION_LABELS[saveActions.primary]}
            onSave={() => requestSave(saveActions.primary)}
            secondaryLabel={saveActions.secondary ? ACTION_LABELS[saveActions.secondary] : undefined}
            onSecondary={
              saveActions.secondary
                ? () => requestSave(saveActions.secondary as SaveAction)
                : undefined
            }
            onReset={handleToolbarReset}
            resetLabel={isEdit ? t.editor.page.resetLabels.descartarCanvis : t.editor.page.resetLabels.reset}
            saving={saving}
            disabledReason={
              !meta.key
                ? t.editor.page.seleccionaTonalitat
                : undefined
            }
          />
          <WysiwygEditor
            ref={editorRef}
            value={editor.value}
            onChange={(v) => {
              editor.setValue(v)
              editor.scheduleCommit(v)
            }}
            onCommit={editor.commit}
            onUndo={editor.undo}
            onRedo={editor.redo}
            chordKey={meta.key}
            placeholder={placeholder}
            disabledReason={
              !meta.key
                ? t.editor.page.seleccionaTonalitat
                : undefined
            }
          />
          {(() => {
            const yt = meta.youtubeUrl.trim()
            if (!yt || !YOUTUBE_URL_REGEX.test(yt)) return null
            const id = youtubeVideoId(yt)
            if (!id) return null
            return (
              <div className="song-yt-embed">
                <iframe
                  src={`https://www.youtube.com/embed/${id}`}
                  title={t.editor.wysiwyg.reproductorYoutube}
                  allow="accelerometer; clipboard-write; encrypted-media; picture-in-picture"
                  allowFullScreen
                />
              </div>
            )
          })()}
        </div>
      </main>

      <ConfirmToast
        open={confirm !== null}
        message={confirmMessage}
        confirmLabel={confirmActionLabel}
        cancelLabel={t.common.accions.cancellar}
        confirmVariant={confirmVariant}
        onConfirm={handleConfirmConfirm}
        onCancel={handleConfirmCancel}
      />
    </>
  )
}
