import * as Schema from "effect/Schema";

import {
  DesignId,
  ForwardCompatibleArray,
  IsoDateTime,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

// Pages agents draw on a thread's design canvas. A page is an HTML render attachment; the canvas
// only stores where it sits and which revision shows.

export const DESIGN_MIN_WIDTH = 240;
export const DESIGN_MAX_WIDTH = 2560;
export const DESIGN_MAX_CHANGES = 500;

export const DesignTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
export const DesignGroup = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
export const DesignWidth = Schema.Int.check(
  Schema.isBetween({ minimum: DESIGN_MIN_WIDTH, maximum: DESIGN_MAX_WIDTH }),
);
const Coordinate = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }));

export const DesignRevision = Schema.Struct({
  revision: Schema.Int,
  attachmentId: TrimmedNonEmptyString,
  /** Page height at the width it was drawn for, until a client measures the live page. */
  height: Schema.Int,
  /** The model that drew it, so parallel explorations can be told apart. */
  model: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
});
export type DesignRevision = typeof DesignRevision.Type;

export const Design = Schema.Struct({
  id: DesignId,
  title: TrimmedNonEmptyString,
  /** Variants of one idea share a group, which the canvas keeps on one row. */
  group: Schema.NullOr(TrimmedNonEmptyString),
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int,
  starred: Schema.Boolean,
  /** The revision on the canvas; restoring an older one moves this back. */
  revision: Schema.Int,
  /** Newest first. Old ones past a limit are left out, never the one that shows. */
  revisions: Schema.Array(DesignRevision),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Design = typeof Design.Type;

export const DesignCanvasInput = Schema.Struct({ threadId: ThreadId });
export type DesignCanvasInput = typeof DesignCanvasInput.Type;

export const DesignCanvas = Schema.Struct({
  /** The thread the canvas belongs to: a subagent or side chat draws on its parent's. */
  threadId: ThreadId,
  designs: ForwardCompatibleArray(Design),
});
export type DesignCanvas = typeof DesignCanvas.Type;

export const DesignChange = Schema.Struct({
  id: DesignId,
  title: Schema.optionalKey(DesignTitle),
  group: Schema.optionalKey(Schema.NullOr(DesignGroup)),
  x: Schema.optionalKey(Coordinate),
  y: Schema.optionalKey(Coordinate),
  width: Schema.optionalKey(DesignWidth),
  starred: Schema.optionalKey(Schema.Boolean),
  revision: Schema.optionalKey(
    Schema.Int.annotate({ description: "Show this saved revision again." }),
  ),
  deleted: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true removes it from the canvas, false restores it." }),
  ),
});
export type DesignChange = typeof DesignChange.Type;

export const DesignUpdateInput = Schema.Struct({
  threadId: ThreadId,
  changes: Schema.Array(DesignChange).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(DESIGN_MAX_CHANGES),
  ),
});
export type DesignUpdateInput = typeof DesignUpdateInput.Type;

/** The changed designs carry this time, so a client can tell when a pushed canvas includes them. */
export const DesignUpdateResult = Schema.Struct({ updatedAt: IsoDateTime });
export type DesignUpdateResult = typeof DesignUpdateResult.Type;

export class DesignError extends Schema.TaggedError<DesignError>()("DesignError", {
  message: Schema.String,
  designId: Schema.optional(DesignId),
  cause: Schema.optional(Schema.Defect()),
}) {}
