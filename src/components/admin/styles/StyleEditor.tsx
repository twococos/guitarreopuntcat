"use client"
/**
 * Editor d'un estil d'acompanyament (/app/admin/styles/[id]): ajustos a l'esquerra; a la dreta,
 * la prova amb el motor real, els patrons (pestanyes), la graella i el mesclador.
 * Es desa sencer amb PUT /api/admin/styles/[id]; avisa abans de sortir amb canvis sense desar.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { getT } from "@/lib/i18n"
import { useToastStore } from "@/hooks/useToasts"
import { AppHeader } from "@/components/songbook/AppHeader"
import { UserWidget } from "@/components/UserWidget"
import { IconPause, IconPlay, IconRotateCcw, IconSave } from "@/components/shared/Icons"
import { DRUM_LANES, PERC_LANES } from "@/lib/player/drumCatalog"
import { replacePattern, setPatternBars } from "@/lib/player/styleEdit"
import { TRACK_IDS, mainPatterns, stepsPerBar, type Pattern, type StyleDef, type TrackId } from "@/lib/player/styleModel"
import { parseProgression } from "@/lib/player/testTimeline"
import { PatternTabs } from "./PatternTabs"
import { StyleGrid, type Velocities } from "./StyleGrid"
import { StyleMixer, type MixState } from "./StyleMixer"
import { StyleSettings } from "./StyleSettings"
import { useInstrumentPresets } from "./useInstrumentPresets"
import { useStylePreview, type PreviewMode } from "./useStylePreview"

interface Loaded {
  style: StyleDef
  builtin: boolean
  /** Hi ha versió modificada a la BD (només als base). */
  modified: boolean
}

const PREFS_KEY = "canconer.styleEditor"

interface Prefs {
  velocities: Velocities
  listen: boolean
}

function readPrefs(): Prefs {
  const def: Prefs = { velocities: { normal: 0.7, alt: 0.95 }, listen: true }
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null
    if (!raw) return def
    const v = raw.velocities
    return {
      velocities: {
        normal: typeof v?.normal === "number" ? v.normal : def.velocities.normal,
        alt: typeof v?.alt === "number" ? v.alt : def.velocities.alt,
      },
      listen: typeof raw.listen === "boolean" ? raw.listen : def.listen,
    }
  } catch {
    return def
  }
}

/** Mut i solo → porta de cada pista i de cada fila de la bateria (1 sona, 0 no). */
function gatesOf(mix: MixState): Record<string, number> {
  const gates: Record<string, number> = {}
  const trackSolo = TRACK_IDS.some((t) => mix.solos.has(t))
  for (const t of TRACK_IDS) gates[t] = mix.mutes.has(t) || (trackSolo && !mix.solos.has(t)) ? 0 : 1
  const lanes = [...DRUM_LANES, ...PERC_LANES].map((l) => `drums.${l}`)
  const laneSolo = lanes.some((k) => mix.solos.has(k))
  for (const k of lanes) gates[k] = mix.mutes.has(k) || (laneSolo && !mix.solos.has(k)) ? 0 : 1
  for (const t of ["acoustic", "electric"]) gates[`${t}.mute`] = mix.mutes.has(`${t}.mute`) ? 0 : 1
  return gates
}

export function StyleEditor({ id }: { id: string }) {
  const t = getT()
  const ts = t.admin.styles
  const te = ts.editor
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [missing, setMissing] = useState(false)
  const [style, setStyle] = useState<StyleDef | null>(null)
  const [saved, setSaved] = useState("")
  const [saving, setSaving] = useState(false)
  const [patternId, setPatternId] = useState("verse")
  const [mode, setMode] = useState<PreviewMode>("loop")
  const [chordsText, setChordsText] = useState("C G Am F")
  const [bpm, setBpm] = useState(100)
  const [songUrl, setSongUrl] = useState("")
  const [prefs, setPrefs] = useState<Prefs>({ velocities: { normal: 0.7, alt: 0.95 }, listen: true })
  const [mix, setMix] = useState<MixState>({ mutes: new Set(), solos: new Set() })

  useEffect(() => setPrefs(readPrefs()), [])
  const savePrefs = (p: Prefs) => {
    setPrefs(p)
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p))
    } catch {
      // sense localStorage: dura la visita
    }
  }

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/styles/${id}`)
    if (res.status === 404) {
      setMissing(true)
      return
    }
    if (!res.ok) {
      useToastStore.getState().show(t.admin.toasts.errorCarregar, { type: "error" })
      return
    }
    const data = (await res.json()) as { style: StyleDef; builtin: boolean; modified: boolean }
    setLoaded({ style: data.style, builtin: data.builtin, modified: data.modified })
    setStyle(data.style)
    setSaved(JSON.stringify(data.style))
    setPatternId((cur) => (data.style.patterns.some((p) => p.id === cur) ? cur : (data.style.patterns[0]?.id ?? "verse")))
    const [lo, hi] = data.style.bpm
    setBpm(lo > 0 && hi > 0 && hi < 400 ? Math.round((lo + hi) / 2) : 100)
  }, [id, t])

  useEffect(() => {
    void load()
  }, [load])

  const dirty = style !== null && JSON.stringify(style) !== saved

  // Avís en sortir amb canvis: tancar la pestanya i els enllaços de la pàgina
  useEffect(() => {
    if (!dirty) return
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest("a[href]")
      if (a && !a.getAttribute("target") && !window.confirm(te.sortirSenseDesar)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener("beforeunload", onBefore)
    document.addEventListener("click", onClick, true)
    return () => {
      window.removeEventListener("beforeunload", onBefore)
      document.removeEventListener("click", onClick, true)
    }
  }, [dirty, te])

  const chords = useMemo(() => parseProgression(chordsText), [chordsText])
  const gates = useMemo(() => gatesOf(mix), [mix])
  const presets = useInstrumentPresets()
  const preview = useStylePreview(style, { pattern: patternId, mode, chords, bpm, gates })

  // Espai: prova / atura (fora dels camps)
  const { toggle } = preview
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName))) return
      if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [toggle])

  async function save() {
    if (!style) return
    setSaving(true)
    const res = await fetch(`/api/admin/styles/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ style }),
    })
    setSaving(false)
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null
      useToastStore.getState().show(data?.error ? `${te.errorDesar} ${data.error}` : te.errorDesar, { type: "error" })
      return
    }
    const data = (await res.json()) as { style: StyleDef }
    setStyle(data.style)
    setSaved(JSON.stringify(data.style))
    if (loaded?.builtin) setLoaded({ ...loaded, modified: true })
    useToastStore.getState().show(te.desat)
    // Els enllaços als presets poden haver canviat: recomptes nous
    void presets.reload()
  }

  async function restore() {
    if (!loaded || !style || !window.confirm(ts.confirmRestaura(style.name))) return
    const res = await fetch(`/api/admin/styles/${id}`, { method: "DELETE" })
    if (!res.ok) {
      useToastStore.getState().show(t.admin.toasts.errorAccio, { type: "error" })
      return
    }
    useToastStore.getState().show(ts.toastRestaurat)
    await load()
  }

  function openSong() {
    const url = songUrl.trim()
    if (!url) return
    window.open(`${url}${url.includes("?") ? "&" : "?"}estil=${encodeURIComponent(id)}`, "_blank", "noopener")
  }

  const { audition } = preview
  const onAudition = useCallback(
    (track: TrackId, lane: string, vel: number, len?: number, over?: StyleDef) => {
      if (prefs.listen || over) audition(track, lane, vel, len, over)
    },
    [audition, prefs.listen],
  )

  const header = (
    <AppHeader
      subtitle={style ? `${t.admin.tabs.estils} · ${style.name}` : t.admin.tabs.estils}
      backLink={{ href: "/app/admin?tab=styles", label: te.enrere }}
      actions={
        <>
          {dirty && <span className="se-dirty">{te.canvisSenseDesar}</span>}
          {loaded?.builtin && loaded.modified && (
            <button type="button" className="btn-xs" onClick={() => void restore()}>
              <IconRotateCcw /> {ts.restaura}
            </button>
          )}
          <button type="button" className="btn-primary se-save" disabled={!dirty || saving} onClick={() => void save()}>
            <IconSave /> {te.desa}
          </button>
          <UserWidget />
        </>
      }
    />
  )

  if (missing) {
    return (
      <>
        {header}
        <p className="se-message">{te.noTrobat}</p>
      </>
    )
  }
  if (!style) {
    return (
      <>
        {header}
        <p className="se-message">{te.carregant}</p>
      </>
    )
  }

  const n = stepsPerBar(style)
  const pattern: Pattern = style.patterns.find((p) => p.id === patternId) ?? style.patterns[0]
  const setPattern = (p: Pattern) => setStyle((s) => (s ? replacePattern(s, p) : s))
  const mains = mainPatterns(style)
  const pct = (v: number) => `${Math.round(v * 100)} %`

  return (
    <>
      {header}
      <div className="se-page">
        <aside className="se-side">
          <label className="se-field">
            <span>{te.nom}</span>
            <input type="text" maxLength={60} value={style.name} onChange={(e) => setStyle({ ...style, name: e.target.value })} />
          </label>
          <code className="styles-id">{style.id}</code>
          <StyleSettings style={style} onChange={setStyle} presets={presets.presets} />
        </aside>

        <main className="se-main">
          <div className="se-transport">
            <button type="button" className={`se-play${preview.playing ? " is-on" : ""}`} onClick={preview.toggle}>
              {preview.playing ? <IconPause /> : <IconPlay />} {preview.playing ? te.stop : te.play}
            </button>
            <label className="se-field se-field-inline" title={te.modeHint}>
              <select value={mode} onChange={(e) => setMode(e.target.value as PreviewMode)}>
                {(["loop", "sequence"] as const).map((m) => (
                  <option key={m} value={m}>
                    {te.mode[m]}
                  </option>
                ))}
              </select>
            </label>
            <label className="se-field se-field-inline" title={te.progressioHint}>
              <span>{te.progressio}</span>
              <input type="text" className="se-chords" value={chordsText} onChange={(e) => setChordsText(e.target.value)} />
            </label>
            <label className="se-field se-field-inline se-bpm">
              <span>{te.bpm}</span>
              <em className="se-num">{bpm}</em>
              <input type="range" min={30} max={220} step={1} value={bpm} onChange={(e) => setBpm(Number(e.target.value))} />
            </label>
            <label className="se-check" title={te.escoltaHint}>
              <input type="checkbox" checked={prefs.listen} onChange={(e) => savePrefs({ ...prefs, listen: e.target.checked })} />
              {te.escolta}
            </label>
            {preview.soundsLoading && <span className="se-hint">{te.carregantSons}</span>}
          </div>

          {style.feel === "free" ? (
            <p className="se-hint">{te.lliureHint}</p>
          ) : (
            <>
              <div className="se-patterns">
                <PatternTabs style={style} active={pattern.id} onSelect={setPatternId} onChange={setStyle} />
              </div>
              <div className="se-pattern-tools">
                <label className="se-field se-field-inline">
                  <span>{te.compassosPatro}</span>
                  <select className="se-bars" value={pattern.bars} onChange={(e) => setPattern(setPatternBars(style, pattern, Number(e.target.value)))}>
                    {[1, 2, 3, 4].map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </label>
                <select
                  value=""
                  onChange={(e) => {
                    const from = style.patterns.find((p) => p.id === e.target.value)
                    if (from) setPattern({ ...pattern, bars: from.bars, events: structuredClone(from.events) })
                  }}
                >
                  <option value="">{te.copiaDe}</option>
                  {style.patterns
                    .filter((p) => p.id !== pattern.id && p.events.length > 0)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className="btn-xs"
                  disabled={pattern.events.length === 0}
                  onClick={() => {
                    if (window.confirm(te.confirmBuida)) setPattern({ ...pattern, events: [] })
                  }}
                >
                  {te.buida}
                </button>
                {pattern.kind === "fill" && (
                  <details className="se-to" title={te.vaCapHint}>
                    <summary>
                      {te.vaCap}:{" "}
                      {pattern.to?.length
                        ? pattern.to.map((x) => style.patterns.find((p) => p.id === x)?.name ?? x).join(", ")
                        : te.vaCapTots}
                    </summary>
                    <div className="se-menu se-menu-static">
                      {mains.map((m) => (
                        <label key={m.id} className="se-check">
                          <input
                            type="checkbox"
                            checked={Boolean(pattern.to?.includes(m.id))}
                            onChange={(e) => {
                              const to = new Set(pattern.to ?? [])
                              if (e.target.checked) to.add(m.id)
                              else to.delete(m.id)
                              const { to: _old, ...rest } = pattern
                              void _old
                              setPattern(to.size ? { ...rest, to: [...to] } : rest)
                            }}
                          />
                          {m.name}
                        </label>
                      ))}
                      <p className="se-hint">{te.vaCapHint}</p>
                    </div>
                  </details>
                )}
                <span className="se-vels" title={te.forcaHint}>
                  <label>
                    {te.forcaClic} <em className="se-num">{pct(prefs.velocities.normal)}</em>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={prefs.velocities.normal}
                      onChange={(e) => savePrefs({ ...prefs, velocities: { ...prefs.velocities, normal: Number(e.target.value) } })}
                    />
                  </label>
                  <label>
                    {te.forcaAlt} <em className="se-num">{pct(prefs.velocities.alt)}</em>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={prefs.velocities.alt}
                      onChange={(e) => savePrefs({ ...prefs, velocities: { ...prefs.velocities, alt: Number(e.target.value) } })}
                    />
                  </label>
                </span>
              </div>
              <p className="se-help">{te.ajuda}</p>
              <StyleGrid
                style={style}
                pattern={pattern}
                onChange={setPattern}
                playing={preview.playing}
                stepNow={() => preview.stepNow(pattern.id, pattern.kind === "fill", n, pattern.bars)}
                velocities={prefs.velocities}
                onAudition={onAudition}
              />
            </>
          )}

          <StyleMixer style={style} onChange={setStyle} mix={mix} onMix={setMix} onAudition={onAudition} presets={presets} />

          <div className="se-song-test">
            <label className="se-field">
              <span>{te.provaCanco}</span>
              <div className="se-pair">
                <input
                  type="url"
                  placeholder={te.provaCancoPlaceholder}
                  value={songUrl}
                  onChange={(e) => setSongUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") openSong()
                  }}
                />
                <button type="button" className="btn-xs" disabled={!songUrl.trim()} onClick={openSong}>
                  {te.obre}
                </button>
              </div>
            </label>
            <p className="se-hint">{te.provaCancoHint}</p>
          </div>
        </main>
      </div>
    </>
  )
}
