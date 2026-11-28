/**
 * Noms per a la UI de l'editor d'estils que surten de més d'un lloc (catàleg de bateria).
 */

import { getT } from "@/lib/i18n"
import { DRUM_SOUNDS, type DrumCategory, type DrumSound } from "@/lib/player/drumCatalog"

/** «Bombo · Virtuosity», «Caixó: greu»… */
export function drumSoundLabel(s: DrumSound): string {
  const te = getT().admin.styles.editor
  const own = te.sons[s.id]
  if (own) return own
  const kit = te.kits[s.kit] ?? s.kit
  return `${te.categoria[s.category] ?? s.category} · ${kit}${s.variant ? ` ${s.variant}` : ""}`
}

/** Sons del catàleg agrupats per categoria (per als desplegables). */
export function drumSoundGroups(): { category: DrumCategory; sounds: DrumSound[] }[] {
  const order: DrumCategory[] = ["kick", "snare", "rim", "clap", "hihat", "cymbal", "tom", "hand", "shaker"]
  return order
    .map((category) => ({ category, sounds: DRUM_SOUNDS.filter((s) => s.category === category) }))
    .filter((g) => g.sounds.length > 0)
}
