"use client"
/**
 * Pestanyes de patró de l'editor d'estils: una per patró (els de secció i els fills, marcats),
 * «+» per afegir-ne (de secció o fill), doble clic per reanomenar, i duplica / esborra del patró
 * actiu. Cada pestanya diu quines seccions el fan servir (o cap destí, als fills).
 */

import { useState } from "react"
import { getT } from "@/lib/i18n"
import { SECTION_TYPES } from "@/lib/editor/sections"
import { addPattern, deletePattern, duplicatePattern, renamePattern } from "@/lib/player/styleEdit"
import type { Pattern, StyleDef } from "@/lib/player/styleModel"
import { IconCopy, IconPencil, IconPlus, IconTrash } from "@/components/shared/Icons"
import { useToastStore } from "@/hooks/useToasts"

export function PatternTabs({
  style,
  active,
  onSelect,
  onChange,
}: {
  style: StyleDef
  active: string
  onSelect: (id: string) => void
  onChange: (s: StyleDef) => void
}) {
  const te = getT().admin.styles.editor
  const [adding, setAdding] = useState(false)

  /** Seccions que fan servir cada patró (per al subtítol de la pestanya). */
  const usedBy = (p: Pattern): string => {
    if (p.kind === "fill") {
      if (!p.to?.length) return te.vaCapTots
      return p.to.map((id) => style.patterns.find((x) => x.id === id)?.name ?? id).join(", ")
    }
    const names: string[] = []
    if (style.sectionMap._start === p.id) names.push(te.seccioAbans)
    for (const t of SECTION_TYPES) if (style.sectionMap[t] === p.id) names.push(t)
    if (style.sectionMap._end === p.id) names.push(te.seccioDespres)
    return names.length ? names.join(", ") : te.sensePatroSeccio
  }

  const rename = (p: Pattern) => {
    const name = window.prompt(te.promptNomPatro, p.name)?.trim()
    if (name) onChange(renamePattern(style, p.id, name.slice(0, 40)))
  }

  const add = (kind: "main" | "fill") => {
    setAdding(false)
    const def = kind === "fill" ? te.nouFill : te.nouPatro
    const name = window.prompt(te.promptNomPatro, def)?.trim()
    if (!name) return
    const r = addPattern(style, kind, name.slice(0, 40))
    onChange(r.style)
    onSelect(r.id)
  }

  const current = style.patterns.find((p) => p.id === active)

  return (
    <div className="se-pattern-tabs" role="tablist">
      {style.patterns.map((p) => (
        <button
          key={p.id}
          type="button"
          role="tab"
          aria-selected={active === p.id}
          className={`se-pattern-tab${active === p.id ? " is-active" : ""}${p.events.length ? " has-own" : ""}${p.kind === "fill" ? " is-fill" : ""}`}
          onClick={() => onSelect(p.id)}
          onDoubleClick={() => rename(p)}
          title={p.kind === "fill" ? te.fillTagHint : undefined}
        >
          <span>
            {p.name}
            {p.kind === "fill" && <span className="se-fill-tag">{te.fillTag}</span>}
          </span>
          <small>{usedBy(p)}</small>
        </button>
      ))}
      <div className="se-pattern-add">
        <button type="button" className="se-icon-btn" title={te.afegeixPatro} onClick={() => setAdding((x) => !x)}>
          <IconPlus />
        </button>
        {adding && (
          <div className="se-menu" onMouseLeave={() => setAdding(false)}>
            <button type="button" onClick={() => add("main")}>
              {te.nouPatro}
            </button>
            <button type="button" onClick={() => add("fill")}>
              {te.nouFill}
            </button>
          </div>
        )}
      </div>
      {current && (
        <div className="se-pattern-ops">
          <button type="button" className="se-icon-btn" title={te.reanomena} onClick={() => rename(current)}>
            <IconPencil />
          </button>
          <button
            type="button"
            className="se-icon-btn"
            title={te.duplicaPatro}
            onClick={() => {
              const r = duplicatePattern(style, current.id, `${current.name} ${te.copiaSufix}`.slice(0, 40))
              onChange(r.style)
              onSelect(r.id)
            }}
          >
            <IconCopy />
          </button>
          <button
            type="button"
            className="se-icon-btn"
            title={te.esborraPatro}
            onClick={() => {
              if (!window.confirm(te.confirmEsborraPatro(current.name))) return
              const next = deletePattern(style, current.id)
              if (!next) {
                useToastStore.getState().show(te.minimUnPatro, { type: "error" })
                return
              }
              onChange(next)
              onSelect(next.patterns[0].id)
            }}
          >
            <IconTrash />
          </button>
        </div>
      )}
    </div>
  )
}
