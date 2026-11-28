/**
 * src/lib/player/eq.ts — Equalitzador de cada canal de l'acompanyament (pur).
 *
 * Cinc bandes fixes per canal: passaalt, prestatge greu, dos pics i prestatge agut, totes
 * desactivables. El motor les converteix en BiquadFilterNodes; l'editor dibuixa la corba amb
 * `eqResponse`, que fa servir les mateixes fórmules (RBJ Audio EQ Cookbook) que WebAudio.
 */

export const EQ_TYPES = ["highpass", "lowshelf", "peaking", "peaking", "highshelf"] as const
export type EqType = "highpass" | "lowshelf" | "peaking" | "highshelf"

export interface EqBand {
  type: EqType
  /** Freqüència, Hz. */
  f: number
  /** Guany, dB (no compta al passaalt). */
  g: number
  q: number
  on: boolean
}

export const EQ_MIN_F = 20
export const EQ_MAX_F = 20000
export const EQ_MAX_DB = 18

/** Bandes d'un canal sense cap efecte (totes apagades, a llocs raonables). */
export function flatEq(): EqBand[] {
  return [
    { type: "highpass", f: 40, g: 0, q: 0.71, on: false },
    { type: "lowshelf", f: 120, g: 0, q: 0.71, on: false },
    { type: "peaking", f: 500, g: 0, q: 1, on: false },
    { type: "peaking", f: 2500, g: 0, q: 1, on: false },
    { type: "highshelf", f: 8000, g: 0, q: 0.71, on: false },
  ]
}

/** Neteja un EQ desat (forma fixa de 5 bandes, valors dins els límits). */
export function normalizeEq(input: readonly Partial<EqBand>[] | undefined): EqBand[] | undefined {
  if (!input || input.length === 0) return undefined
  const base = flatEq()
  const out = base.map((b, i) => {
    const x = input[i] ?? {}
    return {
      type: b.type,
      f: clamp(Number(x.f ?? b.f), EQ_MIN_F, EQ_MAX_F),
      g: clamp(Number(x.g ?? 0), -EQ_MAX_DB, EQ_MAX_DB),
      q: clamp(Number(x.q ?? b.q), 0.1, 18),
      on: Boolean(x.on),
    }
  })
  return isFlat(out) ? undefined : out
}

/** No fa res (cap banda activa amb efecte). */
export function isFlat(bands: readonly EqBand[] | undefined): boolean {
  return !bands || bands.every((b) => !b.on || (b.type !== "highpass" && Math.abs(b.g) < 0.05))
}

function clamp(x: number, lo: number, hi: number): number {
  return Number.isFinite(x) ? Math.min(Math.max(x, lo), hi) : lo
}

/** Coeficients normalitzats (a0 = 1) d'una banda, com els de BiquadFilterNode. */
function coeffs(b: EqBand, sr: number): [number, number, number, number, number] {
  const w0 = (2 * Math.PI * b.f) / sr
  const cos = Math.cos(w0)
  const sin = Math.sin(w0)
  const A = Math.pow(10, b.g / 40)
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number
  switch (b.type) {
    case "highpass": {
      // WebAudio: Q en dB per al passaalt; aquí, Q lineal (el motor la converteix)
      const alpha = sin / (2 * b.q)
      b0 = (1 + cos) / 2
      b1 = -(1 + cos)
      b2 = (1 + cos) / 2
      a0 = 1 + alpha
      a1 = -2 * cos
      a2 = 1 - alpha
      break
    }
    case "peaking": {
      const alpha = sin / (2 * b.q)
      b0 = 1 + alpha * A
      b1 = -2 * cos
      b2 = 1 - alpha * A
      a0 = 1 + alpha / A
      a1 = -2 * cos
      a2 = 1 - alpha / A
      break
    }
    case "lowshelf":
    case "highshelf": {
      // WebAudio fa servir S = 1 als prestatges
      const alpha = (sin / 2) * Math.sqrt(2)
      const k = 2 * Math.sqrt(A) * alpha
      if (b.type === "lowshelf") {
        b0 = A * (A + 1 - (A - 1) * cos + k)
        b1 = 2 * A * (A - 1 - (A + 1) * cos)
        b2 = A * (A + 1 - (A - 1) * cos - k)
        a0 = A + 1 + (A - 1) * cos + k
        a1 = -2 * (A - 1 + (A + 1) * cos)
        a2 = A + 1 + (A - 1) * cos - k
      } else {
        b0 = A * (A + 1 + (A - 1) * cos + k)
        b1 = -2 * A * (A - 1 + (A + 1) * cos)
        b2 = A * (A + 1 + (A - 1) * cos - k)
        a0 = A + 1 - (A - 1) * cos + k
        a1 = 2 * (A - 1 - (A + 1) * cos)
        a2 = A + 1 - (A - 1) * cos - k
      }
      break
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

/** Guany (dB) d'una banda a la freqüència `f`. */
export function bandResponse(b: EqBand, f: number, sr = 48000): number {
  if (!b.on) return 0
  const [b0, b1, b2, a1, a2] = coeffs(b, sr)
  const w = (2 * Math.PI * f) / sr
  const c1 = Math.cos(w)
  const s1 = Math.sin(w)
  const c2 = Math.cos(2 * w)
  const s2 = Math.sin(2 * w)
  const nr = b0 + b1 * c1 + b2 * c2
  const ni = -(b1 * s1 + b2 * s2)
  const dr = 1 + a1 * c1 + a2 * c2
  const di = -(a1 * s1 + a2 * s2)
  const mag = Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
  return 20 * Math.log10(Math.max(mag, 1e-9))
}

/** Corba total (dB) a les freqüències donades. */
export function eqResponse(bands: readonly EqBand[], freqs: readonly number[], sr = 48000): number[] {
  return freqs.map((f) => bands.reduce((sum, b) => sum + bandResponse(b, f, sr), 0))
}

/** `n` freqüències repartides en escala logarítmica de 20 Hz a 20 kHz. */
export function logFreqs(n: number): number[] {
  return Array.from({ length: n }, (_, i) => EQ_MIN_F * Math.pow(EQ_MAX_F / EQ_MIN_F, i / (n - 1)))
}

/** Q lineal → el valor que espera BiquadFilterNode (dB als passaalts/passabaixos). */
export function webAudioQ(b: EqBand): number {
  return b.type === "highpass" ? 20 * Math.log10(b.q) : b.q
}
