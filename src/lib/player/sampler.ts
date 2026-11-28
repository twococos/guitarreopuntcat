/**
 * src/lib/player/sampler.ts — Instruments amb mostres gravades (només navegador).
 *
 * Cada instrument és una carpeta de `public/audio/` (`v1/piano`, `v2/drums/…`) amb un
 * `manifest.json` i MP3 mono:
 *  - melòdic (piano, baix): zones { root, file, vel } → la nota es toca amb la zona de l'arrel més
 *    propera (dins la capa de velocitat) i `playbackRate` = 2^((nota − arrel)/12);
 *  - bateria (kit, caixó): peces { kick: [{ file, vel }], … } (diverses capes o alternances).
 * Els bytes es baixen un sol cop per pàgina (cache de mòdul; el navegador també els desa, rutes
 * versionades i immutables) i es descodifiquen a cada AudioContext. L'atac es detecta en
 * descodificar, perquè el farciment inicial dels MP3 no endarrereixi la nota.
 *
 * Si un instrument no carrega, `voice()` retorna null i el motor fa servir el so sintetitzat.
 */

import type { NoteEvent, Sound } from "./arrange"
import { drumSound } from "./drumCatalog"

export const SAMPLE_BASE = "/audio"

/** Carpeta de l'instrument dins `public/audio` (p. ex. `v1/piano`). */
export type SampleSetId = string

/** Instrument del sampler de cada so melòdic. */
export const MELODIC_SETS: Partial<Record<Sound, SampleSetId>> = {
  piano: "v1/piano",
  bassSample: "v1/bass",
  steel: "v1/steel",
  pluckEl: "v1/electric",
}

/** Instrument del sampler que necessita una nota (null: sintetitzada). */
export function sampleSetOf(ev: Pick<NoteEvent, "sound" | "sample" | "short">): SampleSetId | null {
  if (ev.sound === "drum") return drumSound(ev.sample)?.set ?? null
  if (ev.sound === "pluckEl" && ev.short) return "v1/electric-stac"
  return MELODIC_SETS[ev.sound] ?? null
}

/** Instruments amb mostres que fan servir unes notes (per carregar-los abans de tocar). */
export function sampleSetsOf(events: readonly NoteEvent[]): Set<SampleSetId> {
  const sets = new Set<SampleSetId>()
  for (const e of events) {
    const id = sampleSetOf(e)
    if (id) sets.add(id)
  }
  return sets
}

interface ZoneSrc {
  root: number
  file: string
  /** Velocitat mínima de la capa (0-1). */
  vel?: number
}

interface HitSrc {
  file: string
  vel?: number
}

export interface SampleManifest {
  id: string
  version: number
  /** Guany de l'instrument (per igualar-lo amb la resta). */
  gain?: number
  zones?: ZoneSrc[]
  pieces?: Record<string, HitSrc[]>
}

interface Loaded {
  gain: number
  zones: { root: number; vel: number; buffer: AudioBuffer; offset: number }[]
  pieces: Map<string, { vel: number; buffer: AudioBuffer; offset: number }[]>
}

export interface SampleVoice {
  buffer: AudioBuffer
  rate: number
  offset: number
  gain: number
}

const bytes = new Map<string, Promise<ArrayBuffer>>()

function fetchBytes(url: string): Promise<ArrayBuffer> {
  let p = bytes.get(url)
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${url}`)
      return r.arrayBuffer()
    })
    // Un error no queda a la cache: es podrà tornar a provar
    p.catch(() => bytes.delete(url))
    bytes.set(url, p)
  }
  return p
}

/** Primera mostra audible (menys 0,5 ms): salta el farciment del codificador. */
function onsetOf(buffer: AudioBuffer): number {
  const data = buffer.getChannelData(0)
  let peak = 0
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
  const thr = Math.max(peak * 0.02, 1e-4)
  for (let i = 0; i < data.length; i++) {
    if (Math.abs(data[i]) > thr) return Math.max(i / buffer.sampleRate - 0.0005, 0)
  }
  return 0
}

export class SampleLibrary {
  private sets = new Map<SampleSetId, Loaded | null>()
  private pending = new Map<SampleSetId, Promise<void>>()
  private rr = new Map<string, number>()

  constructor(private ctx: BaseAudioContext) {}

  has(id: SampleSetId): boolean {
    return Boolean(this.sets.get(id))
  }

  /** S'ha provat de carregar i no s'ha pogut (sona sintetitzat). */
  failed(id: SampleSetId): boolean {
    return this.sets.has(id) && this.sets.get(id) === null
  }

  /** Carrega els instruments (com a molt `timeoutMs`). No falla mai: el que no carrega queda en síntesi. */
  async ensure(ids: Iterable<SampleSetId>, timeoutMs = 10000): Promise<void> {
    const loads = [...new Set(ids)].map((id) => this.load(id))
    await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, timeoutMs))])
  }

  private load(id: SampleSetId): Promise<void> {
    if (this.sets.has(id)) return Promise.resolve()
    let p = this.pending.get(id)
    if (!p) {
      p = this.loadSet(id)
        .then((set) => {
          this.sets.set(id, set)
        })
        .catch(() => {
          this.sets.set(id, null)
        })
        .finally(() => this.pending.delete(id))
      this.pending.set(id, p)
    }
    return p
  }

  private async decode(url: string): Promise<{ buffer: AudioBuffer; offset: number }> {
    const raw = await fetchBytes(url)
    // decodeAudioData s'apropia del buffer: se li'n passa una còpia
    const buffer = await this.ctx.decodeAudioData(raw.slice(0))
    return { buffer, offset: onsetOf(buffer) }
  }

  private async loadSet(id: SampleSetId): Promise<Loaded> {
    const base = `${SAMPLE_BASE}/${id}/`
    const manifest = JSON.parse(new TextDecoder().decode(await fetchBytes(`${base}manifest.json`))) as SampleManifest
    const zones = await Promise.all(
      (manifest.zones ?? []).map(async (z) => ({ root: z.root, vel: z.vel ?? 0, ...(await this.decode(base + z.file)) })),
    )
    zones.sort((a, b) => a.root - b.root || a.vel - b.vel)
    const pieces = new Map<string, { vel: number; buffer: AudioBuffer; offset: number }[]>()
    for (const [piece, hits] of Object.entries(manifest.pieces ?? {})) {
      const decoded = await Promise.all(hits.map(async (h) => ({ vel: h.vel ?? 0, ...(await this.decode(base + h.file)) })))
      pieces.set(piece, decoded.sort((a, b) => a.vel - b.vel))
    }
    return { gain: manifest.gain ?? 1, zones, pieces }
  }

  /** So d'una nota (melòdic) o d'una peça (bateria); null si l'instrument no hi és. */
  voice(id: SampleSetId, midi: number, vel: number, piece?: string): SampleVoice | null {
    const set = this.sets.get(id)
    if (!set) return null
    if (piece !== undefined) {
      const hits = set.pieces.get(piece)
      if (!hits || hits.length === 0) return null
      // Capa: la de velocitat mínima més alta que no passa de `vel`; si n'hi ha diverses, alternança
      const layerVel = Math.max(...hits.filter((h) => h.vel <= vel).map((h) => h.vel), hits[0].vel)
      const layer = hits.filter((h) => h.vel === layerVel)
      const key = `${id}:${piece}:${layerVel}`
      const k = this.rr.get(key) ?? 0
      this.rr.set(key, k + 1)
      const h = layer[k % layer.length]
      return { buffer: h.buffer, rate: 1, offset: h.offset, gain: set.gain }
    }
    if (set.zones.length === 0) return null
    const layerVel = Math.max(...set.zones.filter((z) => z.vel <= vel).map((z) => z.vel), set.zones[0].vel)
    let best = set.zones[0]
    let bestD = Infinity
    for (const z of set.zones) {
      if (z.vel !== layerVel) continue
      // Millor una mostra una mica més greu (pujar-la sona més natural que abaixar-la)
      const d = Math.abs(midi - z.root) + (z.root > midi ? 0.5 : 0)
      if (d < bestD) {
        best = z
        bestD = d
      }
    }
    return { buffer: best.buffer, rate: Math.pow(2, (midi - best.root) / 12), offset: best.offset, gain: set.gain }
  }
}
