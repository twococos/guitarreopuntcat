/**
 * src/lib/player/options.ts — Constants del reproductor que fa servir la UI abans de carregar el
 * controlador (que s'importa amb import() dinàmic i no pot entrar al paquet de la pàgina).
 */

import type { MixLevels } from "./engine"

export type PlayerMode = "video" | "solo"

/** Mescla de l'acompanyament (només en mode sol: en mode vídeo sona només el vídeo). */
export type Mix = MixLevels
export type MixTrack = keyof Mix

export const MIX_TRACKS: readonly MixTrack[] = ["acoustic", "electric", "keys", "bass", "drums", "click"]

export const DEFAULT_MIX: Mix = { acoustic: 0.9, electric: 0.9, keys: 0.8, bass: 0.8, drums: 0.75, click: 0 }

/** Mescla desada (localStorage): la d'abans de l'editor d'estils tenia `guitar` i `perc`. */
export function restoreMix(saved: Record<string, unknown> | null): Mix {
  const mix: Mix = { ...DEFAULT_MIX }
  if (!saved) return mix
  const num = (x: unknown) => (typeof x === "number" && x >= 0 && x <= 1 ? x : null)
  const guitar = num(saved.guitar)
  if (guitar !== null) {
    mix.acoustic = guitar
    mix.electric = guitar
  }
  const perc = num(saved.perc)
  if (perc !== null) mix.drums = perc
  for (const k of MIX_TRACKS) {
    const v = num(saved[k])
    if (v !== null) mix[k] = v
  }
  return mix
}

/** Velocitat lliure entre aquests límits, als dos modes (YouTube accepta valors intermedis). */
export const RATE_RANGE = { min: 0.5, max: 1.25, step: 0.05 }
