import * as Schema from "effect/Schema";

import {
  DesignId,
  ForwardCompatibleArray,
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

// A project has one design canvas, which the user and any number of agents share. A page on it is an
// HTML render attachment; the canvas only stores where it sits and which revision shows.

export const DESIGN_MIN_WIDTH = 240;
export const DESIGN_MAX_WIDTH = 2560;
export const DESIGN_MAX_CHANGES = 500;
export const DESIGN_MAX_ASSIGNED = 200;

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
  /** The thread and model that drew it. Both are null for a page the user added. */
  threadId: Schema.NullOr(ThreadId),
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
  /** The address it was saved from, when it is a screen of the running app. */
  capturedFrom: Schema.NullOr(Schema.String),
  /** The revision on the canvas; restoring an older one moves this back. */
  revision: Schema.Int,
  /** Newest first. Old ones past a limit are left out, never the one that shows. */
  revisions: Schema.Array(DesignRevision),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Design = typeof Design.Type;

/** A thread working on this canvas. */
export const DesignAgent = Schema.Struct({
  threadId: ThreadId,
  /** What it was asked about or has drawn. Empty means the whole canvas. */
  designIds: Schema.Array(DesignId),
  createdAt: IsoDateTime,
});
export type DesignAgent = typeof DesignAgent.Type;

const TokenText = Schema.String.check(Schema.isMaxLength(400));
const TokenUses = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const tokenList = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Array(Schema.Struct({ ...fields, uses: TokenUses })).check(Schema.isMaxLength(40));

/** The colors, type and shapes the running app's pages use, most used first. */
export const DesignTokens = Schema.Struct({
  colors: tokenList({
    /** #rrggbb, or #rrggbbaa when it is translucent. */
    value: TokenText,
    role: Schema.Literals(["text", "background", "border"]),
    /** The app's own CSS variable for it, such as `--primary`. */
    name: Schema.NullOr(TokenText),
  }),
  type: tokenList({
    family: TokenText,
    size: TokenText,
    weight: TokenText,
    lineHeight: TokenText,
  }),
  radii: tokenList({ value: TokenText }),
  shadows: tokenList({ value: TokenText }),
});
export type DesignTokens = typeof DesignTokens.Type;

export const DesignCanvasInput = Schema.Struct({ projectId: ProjectId });
export type DesignCanvasInput = typeof DesignCanvasInput.Type;

export const DesignCanvas = Schema.Struct({
  projectId: ProjectId,
  designs: ForwardCompatibleArray(Design),
  agents: ForwardCompatibleArray(DesignAgent),
  /** Read from the screens saved from the app; null until there is one. */
  system: Schema.NullOr(DesignTokens),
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
  projectId: ProjectId,
  changes: Schema.Array(DesignChange).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(DESIGN_MAX_CHANGES),
  ),
});
export type DesignUpdateInput = typeof DesignUpdateInput.Type;

/** The changed designs carry this time, so a client can tell when a pushed canvas includes them. */
export const DesignUpdateResult = Schema.Struct({ updatedAt: IsoDateTime });
export type DesignUpdateResult = typeof DesignUpdateResult.Type;

/** Adds a page without an agent: an empty one to describe, or a copy to try something on. */
export const DesignCreateInput = Schema.Struct({
  projectId: ProjectId,
  title: DesignTitle,
  width: DesignWidth,
  copyOf: Schema.optionalKey(DesignId),
  /** Defaults to the group of the design it copies. */
  group: Schema.optionalKey(DesignGroup),
});
export type DesignCreateInput = typeof DesignCreateInput.Type;

/** Saves the page a browser tab shows, as an editable copy. */
export const DesignCaptureInput = Schema.Struct({
  projectId: ProjectId,
  /** The browser the tab is in. */
  threadId: ThreadId,
  tabId: TrimmedNonEmptyString,
  title: Schema.optionalKey(DesignTitle),
});
export type DesignCaptureInput = typeof DesignCaptureInput.Type;

export const DesignAddResult = Schema.Struct({ design: Design });
export type DesignAddResult = typeof DesignAddResult.Type;

export const DesignAssignInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  /** Empty for the whole canvas; null takes the agent off it, which leaves its thread alone. */
  designIds: Schema.NullOr(Schema.Array(DesignId).check(Schema.isMaxLength(DESIGN_MAX_ASSIGNED))),
});
export type DesignAssignInput = typeof DesignAssignInput.Type;

export class DesignError extends Schema.TaggedError<DesignError>()("DesignError", {
  message: Schema.String,
  designId: Schema.optional(DesignId),
  cause: Schema.optional(Schema.Defect()),
}) {}
