/**
 * src/lib/player/styles.ts — IDs dels estils base i tria de l'estil efectiu.
 *
 * Els IDs són contracte amb el transcriptor (camp `rhythm.style` de l'anàlisi, vegeu
 * docs/api_worker.md) i amb `songs.rhythm`: no se'n reanomena cap. Els patrons són a
 * builtinStyles.ts (model a styleModel.ts); l'admin en pot crear de nous (amb un altre ID).
 */

export const STYLE_IDS = [
  "pop",
  "balada",
  "rock",
  "folk",
  "rumba",
  "havanera",
  "marxa",
  "reggae",
  "bossa",
  "swing",
  "vals",
  "vals-arpegi",
  "compost-arpegi",
  "compost-rasgueig",
  "lliure",
] as const

export type StyleId = (typeof STYLE_IDS)[number]

export function isStyleId(x: unknown): x is StyleId {
  return typeof x === "string" && (STYLE_IDS as readonly string[]).includes(x)
}

/**
 * Estil per defecte quan ni l'admin ni el transcriptor n'han triat cap: pel compàs i el tempo.
 * `pulsesPerBar` i `bpm` són de la pulsació (en 6/8, la negra amb punt).
 */
export function defaultStyle(pulsesPerBar: number, compound: boolean, bpm: number | null): StyleId {
  const tempo = bpm ?? 100
  if (compound) return tempo < 60 ? "compost-arpegi" : "compost-rasgueig"
  if (pulsesPerBar === 3) return tempo < 100 ? "vals-arpegi" : "vals"
  if (tempo < 85) return "balada"
  return "pop"
}

/**
 * Estil efectiu: el fixat per l'admin (`songs.rhythm`), el detectat pel transcriptor o, si no
 * n'hi ha cap, el per defecte. `known` diu quins IDs existeixen (base + els creats a l'admin).
 */
export function effectiveStyle(
  fixed: string | null | undefined,
  detected: string | null | undefined,
  fallback: StyleId,
  known: (id: string) => boolean = isStyleId,
): { id: string; source: "fixed" | "detected" | "default" } {
  if (fixed && known(fixed)) return { id: fixed, source: "fixed" }
  if (detected && known(detected)) return { id: detected, source: "detected" }
  return { id: fallback, source: "default" }
}
