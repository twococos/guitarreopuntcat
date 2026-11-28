"use client"
/**
 * Mesclador de l'editor d'estils (a sota de la graella): una tira per pista amb un fader vertical
 * (nivell de l'estil, en dB), Mut i Solo (només a la prova) i l'EQ (i l'amplificador a
 * l'elèctrica); i la secció de la bateria, amb una subtira per fila: so del catàleg, nivell, EQ, i
 * les files de percussió extra. Cada guitarra té, a més, la subtira «Mute» (notes apagades: nivell,
 * EQ i el diàleg del cop i la cua) i el teclat amb orgue, el diàleg del Hammond. Cada tira té el
 * botó de preset d'instrument. Els nivells i els EQ es desen a l'estil: també sonen al reproductor.
 */

import { useState } from "react"
import { getT } from "@/lib/i18n"
import { DRUM_KIT_IDS, soundForLane } from "@/lib/player/drumCatalog"
import { addPercLane, applyKit, removePercLane } from "@/lib/player/styleEdit"
import {
  MUTE_TRACKS,
  TRACK_IDS,
  drumLanes,
  isOrganTimbre,
  muteOf,
  type DrumPieceDef,
  type StyleDef,
  type TrackDef,
  type TrackId,
} from "@/lib/player/styleModel"
import { isFlat, type EqBand } from "@/lib/player/eq"
import { IconPlus, IconX } from "@/components/shared/Icons"
import { AmpDialog } from "./AmpDialog"
import { EqDialog } from "./EqDialog"
import { MuteDialog } from "./MuteDialog"
import { OrganDialog } from "./OrganDialog"
import { PresetMenu } from "./PresetMenu"
import type { PresetsApi } from "./useInstrumentPresets"
import { drumSoundGroups, drumSoundLabel } from "./labels"

export interface MixState {
  mutes: ReadonlySet<string>
  solos: ReadonlySet<string>
}

const dB = (v: number) => (v <= 0.001 ? "−∞" : `${v >= 1 ? "+" : ""}${(20 * Math.log10(v)).toFixed(1)}`)

function Fader({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="mx-fader">
      <input
        type="range"
        min={0}
        max={2}
        step={0.01}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(1)}
      />
      <span className="mx-db">{dB(value)}</span>
    </div>
  )
}

export function StyleMixer({
  style,
  onChange,
  mix,
  onMix,
  onAudition,
  presets,
}: {
  style: StyleDef
  onChange: (s: StyleDef) => void
  mix: MixState
  onMix: (m: MixState) => void
  onAudition: (track: TrackId, lane: string, vel: number, len?: number, over?: StyleDef) => void
  presets: PresetsApi
}) {
  const te = getT().admin.styles.editor
  const [eqOf, setEqOf] = useState<string | null>(null)
  const [ampOpen, setAmpOpen] = useState(false)
  const [muteOpen, setMuteOpen] = useState<TrackId | null>(null)
  const [organOpen, setOrganOpen] = useState(false)
  const tracks = TRACK_IDS.filter((t) => style.tracks[t])
  if (tracks.length === 0) return null

  const setTrack = (t: TrackId, def: TrackDef) => onChange({ ...style, tracks: { ...style.tracks, [t]: def } })
  const drums = style.tracks.drums
  const setPiece = (lane: string, patch: Partial<DrumPieceDef>) => {
    if (!drums) return
    const pieces = { ...(drums.pieces ?? {}) }
    pieces[lane] = { ...(pieces[lane] ?? {}), ...patch }
    const next = { ...style, tracks: { ...style.tracks, drums: { ...drums, pieces } } }
    onChange(next)
    return next
  }
  const setMute = (t: TrackId, patch: Partial<ReturnType<typeof muteOf>>) => {
    const def = style.tracks[t]
    if (def) setTrack(t, { ...def, mute: { ...muteOf(def), ...patch } })
  }
  const toggle = (which: "mutes" | "solos", key: string) => {
    const set = new Set(mix[which])
    if (set.has(key)) set.delete(key)
    else set.add(key)
    onMix({ ...mix, [which]: set })
  }

  const msButtons = (key: string) => (
    <div className="mx-ms">
      <button type="button" className={`mx-btn${mix.mutes.has(key) ? " is-mute" : ""}`} title={te.mutHint} onClick={() => toggle("mutes", key)}>
        {te.mut}
      </button>
      <button type="button" className={`mx-btn${mix.solos.has(key) ? " is-solo" : ""}`} title={te.soloHint} onClick={() => toggle("solos", key)}>
        {te.solo}
      </button>
    </div>
  )

  // EQ obert: una pista ("bass") o una fila de la bateria ("drums.kick")
  let eqTitle = ""
  let eqBands: EqBand[] | undefined
  let eqSet: ((b: EqBand[]) => void) | null = null
  if (eqOf) {
    const [t, lane] = eqOf.split(".") as [TrackId, string | undefined]
    const def = style.tracks[t]
    if (def && lane === "mute") {
      eqTitle = te.eqTitol(`${te.pistes[t]} · ${te.muteStrip}`)
      eqBands = def.mute?.eq
      eqSet = (b) => setMute(t, { eq: b })
    } else if (def && lane) {
      eqTitle = te.eqTitol(`${te.pistes.drums} · ${te.carrils.drums[lane] ?? lane}`)
      eqBands = def.pieces?.[lane]?.eq
      eqSet = (b) => setPiece(lane, { eq: b })
    } else if (def) {
      eqTitle = te.eqTitol(te.pistes[t])
      eqBands = def.eq
      eqSet = (b) => setTrack(t, { ...def, eq: b })
    }
  }

  const groups = drumSoundGroups()

  return (
    <section className="mx" aria-label={te.mesclador}>
      <div className="mx-head">
        <h3>{te.mesclador}</h3>
        <span className="se-hint">{te.mescladorHint}</span>
      </div>
      <div className="mx-strips">
        {tracks.map((t) => {
          const def = style.tracks[t]!
          const mute = muteOf(def)
          return (
            <div key={t} className="mx-group">
              <div className="mx-strip">
                <span className="mx-name" title={te.pistes[t]}>
                  {te.pistes[t]}
                </span>
                <PresetMenu track={t} def={def} api={presets} onChange={(d) => setTrack(t, d)} />
                <Fader value={def.level} label={te.pistes[t]} onChange={(level) => setTrack(t, { ...def, level })} />
                {msButtons(t)}
                <button type="button" className={`mx-btn mx-wide${isFlat(def.eq) ? "" : " is-active"}`} onClick={() => setEqOf(t)}>
                  {te.eq}
                </button>
                {t === "electric" && (
                  <button type="button" className={`mx-btn mx-wide${def.amp ? " is-active" : ""}`} onClick={() => setAmpOpen(true)}>
                    {te.amp}
                  </button>
                )}
                {t === "keys" && isOrganTimbre(def.timbre) && (
                  <button type="button" className={`mx-btn mx-wide${def.organ ? " is-active" : ""}`} onClick={() => setOrganOpen(true)}>
                    {te.orgue}
                  </button>
                )}
              </div>
              {MUTE_TRACKS.has(t) && (
                <div className="mx-strip mx-strip-sub mx-strip-mute">
                  <span className="mx-name" title={te.muteStripHint}>
                    {te.muteStrip}
                  </span>
                  <Fader value={mute.level} label={`${te.pistes[t]} · ${te.muteStrip}`} onChange={(level) => setMute(t, { level })} />
                  <div className="mx-ms">
                    <button
                      type="button"
                      className={`mx-btn${mix.mutes.has(`${t}.mute`) ? " is-mute" : ""}`}
                      title={te.mutHint}
                      onClick={() => toggle("mutes", `${t}.mute`)}
                    >
                      {te.mut}
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`mx-btn mx-wide${isFlat(mute.eq) ? "" : " is-active"}`}
                    onClick={() => setEqOf(`${t}.mute`)}
                  >
                    {te.eq}
                  </button>
                  <button type="button" className={`mx-btn mx-wide${def.mute ? " is-active" : ""}`} onClick={() => setMuteOpen(t)}>
                    {te.muteAjusta}
                  </button>
                </div>
              )}
            </div>
          )
        })}

        {drums && (
          <div className="mx-drums">
            <div className="mx-drums-head">
              <strong>{te.pistes.drums}</strong>
              <select
                value=""
                title={te.kitOmple}
                onChange={(e) => {
                  if (e.target.value) onChange(applyKit(style, e.target.value))
                }}
              >
                <option value="">{te.kitOmple}</option>
                {DRUM_KIT_IDS.map((k) => (
                  <option key={k} value={k}>
                    {te.timbres[k] ?? k}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="se-add-track"
                title={te.afegeixPercHint}
                onClick={() => {
                  const r = addPercLane(style)
                  if (r) onChange(r.style)
                }}
              >
                <IconPlus /> {te.afegeixPerc}
              </button>
            </div>
            <div className="mx-strips mx-sub">
              {drumLanes(style).map((lane) => {
                const piece = drums.pieces?.[lane]
                const snd = soundForLane(drums.timbre, lane, piece?.sound)
                const key = `drums.${lane}`
                return (
                  <div key={lane} className="mx-strip mx-strip-sub">
                    <span className="mx-name" title={te.carrils.drums[lane] ?? lane}>
                      {te.carrils.drums[lane] ?? lane}
                    </span>
                    <select
                      className="mx-sound"
                      value={snd.id}
                      title={`${te.soHint}: ${drumSoundLabel(snd)}`}
                      onChange={(e) => {
                        const next = setPiece(lane, { sound: e.target.value })
                        if (next) onAudition("drums", lane, 0.8, undefined, next)
                      }}
                    >
                      {groups.map((g) => (
                        <optgroup key={g.category} label={te.categories[g.category]}>
                          {g.sounds.map((s) => (
                            <option key={s.id} value={s.id}>
                              {drumSoundLabel(s)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <Fader value={piece?.level ?? 1} label={te.carrils.drums[lane] ?? lane} onChange={(level) => setPiece(lane, { level })} />
                    {msButtons(key)}
                    <button type="button" className={`mx-btn mx-wide${isFlat(piece?.eq) ? "" : " is-active"}`} onClick={() => setEqOf(key)}>
                      {te.eq}
                    </button>
                    {lane.startsWith("perc") && (
                      <button type="button" className="se-icon-btn" title={te.treuFila} onClick={() => onChange(removePercLane(style, lane))}>
                        <IconX />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {eqOf && eqSet && <EqDialog title={eqTitle} bands={eqBands} onChange={eqSet} onClose={() => setEqOf(null)} />}
      {muteOpen && style.tracks[muteOpen] && (
        <MuteDialog
          title={te.pistes[muteOpen]}
          def={style.tracks[muteOpen]!}
          onChange={(d) => setTrack(muteOpen, d)}
          onClose={() => setMuteOpen(null)}
          onTest={() => onAudition(muteOpen, "M", 0.8, undefined, style)}
        />
      )}
      {organOpen && style.tracks.keys && (
        <OrganDialog
          def={style.tracks.keys}
          onChange={(d) => setTrack("keys", d)}
          onClose={() => setOrganOpen(false)}
          onTest={() => onAudition("keys", "chord", 0.7, Math.max(1, style.pulses * style.sub), style)}
        />
      )}
      {ampOpen && style.tracks.electric && (
        <AmpDialog def={style.tracks.electric} onChange={(d) => setTrack("electric", d)} onClose={() => setAmpOpen(false)} />
      )}
    </section>
  )
}
