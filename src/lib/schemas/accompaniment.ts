/**
 * src/lib/schemas/accompaniment.ts — Validació dels estils d'acompanyament (editor de l'admin).
 * El model és a src/lib/player/styleModel.ts; aquí, la forma que accepta l'API.
 */

import { z } from "zod"
import { drumSound } from "../player/drumCatalog"
import { EQ_MAX_DB, EQ_MAX_F, EQ_MIN_F } from "../player/eq"
import { LANES, MUTE_LIMITS, SECTION_SLOTS, TIMBRES, TRACK_IDS, normalizeStyle, type StyleDef } from "../player/styleModel"

/** ID d'un estil: minúscules, xifres i guionets (també fa d'slug a `songs.rhythm`). */
export const styleIdSchema = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)

const patternIdSchema = z
  .string()
  .min(1)
  .max(30)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)

const trackSchema = z.enum(TRACK_IDS)

const stepSchema = z
  .object({
    step: z.number().int().min(0).max(4 * 8 * 6),
    track: trackSchema,
    lane: z.string().min(1).max(8),
    vel: z.number().min(0).max(1),
    len: z.number().int().min(1).max(4 * 8 * 6).optional(),
  })
  .refine((e) => LANES[e.track].includes(e.lane), { message: "Carril desconegut" })

const patternSchema = z.object({
  id: patternIdSchema,
  name: z.string().trim().min(1).max(40),
  kind: z.enum(["main", "fill"]),
  bars: z.number().int().min(1).max(4),
  events: z.array(stepSchema).max(3000),
  to: z.array(patternIdSchema).max(40).optional(),
})

const eqSchema = z
  .array(
    z.object({
      type: z.enum(["highpass", "lowshelf", "peaking", "highshelf"]),
      f: z.number().min(EQ_MIN_F).max(EQ_MAX_F),
      g: z.number().min(-EQ_MAX_DB).max(EQ_MAX_DB),
      q: z.number().min(0.1).max(18),
      on: z.boolean(),
    }),
  )
  .max(5)

const ampSchema = z.object({
  gain: z.number().min(0).max(1),
  bass: z.number().min(-1).max(1),
  mid: z.number().min(-1).max(1),
  treble: z.number().min(-1).max(1),
  level: z.number().min(0).max(1.5),
})

const pieceSchema = z.object({
  sound: z
    .string()
    .max(40)
    .refine((s) => drumSound(s) !== null, { message: "So de bateria desconegut" })
    .optional(),
  level: z.number().min(0).max(2).optional(),
  eq: eqSchema.optional(),
})

const organSchema = z.object({
  drawbars: z.array(z.number().int().min(0).max(8)).length(9),
  perc: z.union([z.literal(0), z.literal(2), z.literal(3)]),
  percSoft: z.boolean(),
  percFast: z.boolean(),
  click: z.number().min(0).max(1),
  drive: z.number().min(0).max(1),
  leslie: z.object({
    mode: z.enum(["stop", "slow", "fast"]),
    slow: z.number().min(0.1).max(3),
    fast: z.number().min(3).max(10),
    accel: z.number().min(0.05).max(3),
    depth: z.number().min(0).max(1),
    tremolo: z.number().min(0).max(1),
    balance: z.number().min(-1).max(1),
  }),
})

const muteSchema = z.object({
  level: z.number().min(0).max(2),
  attack: z.number().min(0).max(1),
  tone: z.number().min(MUTE_LIMITS.tone[0]).max(MUTE_LIMITS.tone[1]),
  decay: z.number().min(MUTE_LIMITS.decay[0]).max(MUTE_LIMITS.decay[1]),
  reverb: z.number().min(MUTE_LIMITS.reverb[0]).max(MUTE_LIMITS.reverb[1]),
  eq: eqSchema.optional(),
})

export const instrumentPresetIdSchema = patternIdSchema

export const trackDefSchema = z.object({
  timbre: z.string(),
  level: z.number().min(0).max(2),
  fill: z.string().max(8).optional(),
  octave: z.number().int().min(-2).max(2).optional(),
  eq: eqSchema.optional(),
  amp: ampSchema.optional(),
  pieces: z.record(z.string().max(8), pieceSchema).optional(),
  organ: organSchema.optional(),
  mute: muteSchema.optional(),
  preset: instrumentPresetIdSchema.optional(),
})

export const styleDefSchema = z
  .object({
    v: z.literal(3),
    id: styleIdSchema,
    name: z.string().trim().min(1).max(60),
    feel: z.enum(["simple", "compound", "free"]),
    meters: z.array(z.number().int().min(1).max(12)).min(1).max(6),
    bpm: z.tuple([z.number().min(0).max(400), z.number().min(0).max(400)]),
    pulses: z.number().int().min(1).max(8),
    sub: z.number().int().min(1).max(6),
    swing: z.number().min(0).max(0.5),
    humanize: z.object({ ms: z.number().min(0).max(30), vel: z.number().min(0).max(0.3) }),
    tracks: z.object(Object.fromEntries(TRACK_IDS.map((t) => [t, trackDefSchema.optional()])) as Record<
      (typeof TRACK_IDS)[number],
      z.ZodOptional<typeof trackDefSchema>
    >),
    patterns: z.array(patternSchema).min(1).max(24),
    sectionMap: z.object(Object.fromEntries(SECTION_SLOTS.map((t) => [t, z.string().max(30)])) as Record<
      (typeof SECTION_SLOTS)[number],
      z.ZodString
    >),
    transitions: z.object({
      fillBefore: z.enum(["never", "pattern-change", "every-section"]),
      crashOnSection: z.boolean(),
      outroRing: z.boolean(),
    }),
  })
  .superRefine((s, ctx) => {
    for (const t of TRACK_IDS) {
      const def = s.tracks[t]
      if (def && !TIMBRES[t].includes(def.timbre)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tracks", t, "timbre"], message: "Timbre desconegut" })
      }
      if (def?.fill && !LANES[t].includes(def.fill)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tracks", t, "fill"], message: "Farciment desconegut" })
      }
    }
    if (!s.patterns.some((p) => p.kind === "main")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["patterns"], message: "Cal almenys un patró de secció" })
    }
    const ids = s.patterns.map((p) => p.id)
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["patterns"], message: "Dos patrons amb el mateix ID" })
    }
  })

/** Valida i normalitza (esdeveniments fora del patró o repetits fora, ordre estable). */
export function parseStyleDef(input: unknown): { ok: true; style: StyleDef } | { ok: false; error: string } {
  const r = styleDefSchema.safeParse(input)
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "Estil no vàlid" }
  return { ok: true, style: normalizeStyle(r.data as StyleDef) }
}

/** Crear un estil: nou de zero o duplicant-ne un altre. */
export const createStyleSchema = z.object({
  id: styleIdSchema,
  name: z.string().trim().min(1).max(60),
  from: z.string().max(40).optional(),
})

const presetDefSchema = trackDefSchema.omit({ fill: true, preset: true })

/** Crear un preset d'instrument: nom, instrument i ajustos. */
export const createPresetSchema = z.object({
  name: z.string().trim().min(1).max(40),
  track: trackSchema,
  def: presetDefSchema,
})

/** Canviar el nom i/o els ajustos d'un preset (els ajustos es propaguen als estils enllaçats). */
export const updatePresetSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  def: presetDefSchema.optional(),
})
