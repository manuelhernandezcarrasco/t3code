import * as Schema from "effect/Schema";

import {
  CanvasPageId,
  DesignId,
  ForwardCompatibleArray,
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

// A project has one design canvas, which the user and any number of agents share. It is split into
// named pages. What sits on a page is a design, which is an HTML render attachment, or a file the
// user added; the canvas only stores where it sits and which revision shows.

export const DESIGN_MIN_WIDTH = 240;
export const DESIGN_MAX_WIDTH = 2560;
export const DESIGN_FILE_MIN_WIDTH = 24;
export const DESIGN_FILE_MAX_BYTES = 50 * 1024 * 1024;
const DESIGN_MAX_CHANGES = 500;
export const DESIGN_MAX_ASSIGNED = 200;
export const DESIGN_MAX_PAGES = 100;

export const DesignTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
export const DesignGroup = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
export const DesignWidth = Schema.Int.check(
  Schema.isBetween({ minimum: DESIGN_MIN_WIDTH, maximum: DESIGN_MAX_WIDTH }),
);
const Coordinate = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }));

export const CanvasPageName = TrimmedNonEmptyString.check(Schema.isMaxLength(80));

export const CanvasPage = Schema.Struct({
  id: CanvasPageId,
  name: TrimmedNonEmptyString,
  updatedAt: IsoDateTime,
});
export type CanvasPage = typeof CanvasPage.Type;

/** A picture larger than this either way shows as a card. */
export const DESIGN_FILE_MAX_PIXELS = 100_000;
const FilePixels = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: DESIGN_FILE_MAX_PIXELS })),
);

/** A file on the canvas as it is, such as a reference picture, a logo or a brand guide. */
export const DesignFile = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  sizeBytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: DESIGN_FILE_MAX_BYTES })),
  /** Its own size when it is a picture or a video; null for a file that shows as a card. */
  width: FilePixels,
  height: FilePixels,
});
export type DesignFile = typeof DesignFile.Type;

export const DESIGN_NOTE_COLORS = ["yellow", "blue", "green", "pink", "gray"] as const;
export const DESIGN_NOTE_MAX_LENGTH = 4_000;

/** Words on the canvas itself, for people and agents alike. */
export const DesignNote = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(DESIGN_NOTE_MAX_LENGTH)),
  color: Schema.Literals(DESIGN_NOTE_COLORS),
});
export type DesignNote = typeof DesignNote.Type;

export const DesignRevision = Schema.Struct({
  revision: Schema.Int,
  attachmentId: TrimmedNonEmptyString,
  /** Page height at the width it was drawn for, until a client measures the live page. */
  height: Schema.Int,
  /** The thread and model that drew it. Both are null for a page the user added or edited. */
  threadId: Schema.NullOr(ThreadId),
  model: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
});
export type DesignRevision = typeof DesignRevision.Type;

export const Design = Schema.Struct({
  id: DesignId,
  pageId: CanvasPageId,
  title: TrimmedNonEmptyString,
  /** Variants of one idea share a group, which the canvas keeps on one row. */
  group: Schema.NullOr(TrimmedNonEmptyString),
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int,
  /** Higher ones cover lower ones. */
  z: Schema.Int,
  /** Stays where it is until the user unlocks it. */
  locked: Schema.Boolean,
  starred: Schema.Boolean,
  /** The address it was saved from, when it is a screen of the running app. */
  capturedFrom: Schema.NullOr(Schema.String),
  /** Set when this is a file instead of a drawn page. */
  file: Schema.NullOr(DesignFile),
  /** Set when this is a note instead, which has no revisions. */
  note: Schema.NullOr(DesignNote),
  /** The revision on the canvas; restoring an older one moves this back. */
  revision: Schema.Int,
  /**
   * Newest first. Old ones past a limit are left out, and so are the steps of the user's own edits
   * in a row, never the one that shows.
   */
  revisions: Schema.Array(DesignRevision),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Design = typeof Design.Type;

/** A thread working on this canvas. */
export const DesignAgent = Schema.Struct({
  threadId: ThreadId,
  /** The page it was last asked about or drew on. */
  pageId: CanvasPageId,
  /** What it was asked about or has drawn. Empty means the whole page. */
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
  /** In the order they are listed; there is always one. */
  pages: Schema.Array(CanvasPage),
  /** The designs of every page. */
  designs: ForwardCompatibleArray(Design),
  agents: ForwardCompatibleArray(DesignAgent),
  /** Read from the screens saved from the app; null until there is one. */
  system: Schema.NullOr(DesignTokens),
});
export type DesignCanvas = typeof DesignCanvas.Type;

/** The whole canvas first, then only what changed, as a drag sends a change for every drop. */
export const DesignCanvasUpdate = Schema.Union([
  Schema.Struct({ type: Schema.Literal("canvas"), canvas: DesignCanvas }),
  Schema.Struct({
    type: Schema.Literal("changes"),
    /** New designs, and the whole of each one that changed. */
    designs: ForwardCompatibleArray(Design),
    removed: Schema.Array(DesignId),
    // What is left out is as it was.
    pages: Schema.optionalKey(DesignCanvas.fields.pages),
    agents: Schema.optionalKey(DesignCanvas.fields.agents),
    system: Schema.optionalKey(DesignCanvas.fields.system),
  }),
]);
export type DesignCanvasUpdate = typeof DesignCanvasUpdate.Type;

/** The order the server lists them in. */
const inListOrder = (a: Design, b: Design) =>
  a.createdAt !== b.createdAt
    ? a.createdAt < b.createdAt
      ? -1
      : 1
    : a.z - b.z || (a.id < b.id ? -1 : 1);

/** Designs that did not change stay the same objects, so the canvas draws only the others again. */
export function applyCanvasUpdate(
  canvas: DesignCanvas | null,
  update: DesignCanvasUpdate,
): DesignCanvas | null {
  if (update.type === "canvas") return update.canvas;
  if (canvas === null) return null;
  const { type: _type, designs, removed, ...rest } = update;
  if (designs.length === 0 && removed.length === 0) return { ...canvas, ...rest };
  const replaced = new Set([...designs.map(({ id }) => id), ...removed]);
  return {
    ...canvas,
    ...rest,
    designs: [...canvas.designs.filter(({ id }) => !replaced.has(id)), ...designs].sort(
      inListOrder,
    ),
  };
}

export const DesignChange = Schema.Struct({
  id: DesignId,
  pageId: Schema.optionalKey(CanvasPageId.annotate({ description: "Move it to this page." })),
  title: Schema.optionalKey(DesignTitle),
  group: Schema.optionalKey(Schema.NullOr(DesignGroup)),
  x: Schema.optionalKey(Coordinate),
  y: Schema.optionalKey(Coordinate),
  width: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ minimum: DESIGN_FILE_MIN_WIDTH, maximum: DESIGN_MAX_WIDTH }),
    ),
  ),
  z: Schema.optionalKey(
    Coordinate.annotate({ description: "Stacking order; higher covers lower." }),
  ),
  locked: Schema.optionalKey(Schema.Boolean),
  starred: Schema.optionalKey(Schema.Boolean),
  note: Schema.optionalKey(DesignNote.annotate({ description: "Only for a note." })),
  revision: Schema.optionalKey(
    Schema.Int.annotate({ description: "Show this saved revision again." }),
  ),
  deleted: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true removes it from the canvas, false restores it." }),
  ),
});
export type DesignChange = typeof DesignChange.Type;

export const CanvasPageChange = Schema.Struct({
  id: CanvasPageId,
  name: Schema.optionalKey(CanvasPageName),
  position: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      description: "Place in the list, from 0.",
    }),
  ),
  deleted: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true removes the page and what is on it, false restores both.",
    }),
  ),
});
export type CanvasPageChange = typeof CanvasPageChange.Type;

export const DesignChanges = Schema.Array(DesignChange).check(
  Schema.isMaxLength(DESIGN_MAX_CHANGES),
);
export const CanvasPageChanges = Schema.Array(CanvasPageChange).check(
  Schema.isMaxLength(DESIGN_MAX_PAGES),
);

export const DesignUpdateInput = Schema.Struct({
  projectId: ProjectId,
  changes: DesignChanges,
  pages: CanvasPageChanges,
});
export type DesignUpdateInput = typeof DesignUpdateInput.Type;

/** What changed carries this time, so a client can tell when a pushed canvas includes them. */
export const DesignUpdateResult = Schema.Struct({ updatedAt: IsoDateTime });
export type DesignUpdateResult = typeof DesignUpdateResult.Type;

export const CanvasPageAddInput = Schema.Struct({
  projectId: ProjectId,
  name: CanvasPageName,
  /** Starts it with a copy of everything on this page, and lists it after that page. */
  copyOf: Schema.optionalKey(CanvasPageId),
});
export type CanvasPageAddInput = typeof CanvasPageAddInput.Type;

export const CanvasPageAddResult = Schema.Struct({ page: CanvasPage });
export type CanvasPageAddResult = typeof CanvasPageAddResult.Type;

/** Puts an uploaded file on the canvas. An HTML page becomes a design that can be edited. */
export const DesignAddFileInput = Schema.Struct({
  projectId: ProjectId,
  pageId: CanvasPageId,
  /** From `attachments.createUploadUrl`, once the bytes are there. */
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  file: DesignFile,
  x: Coordinate,
  y: Coordinate,
});
export type DesignAddFileInput = typeof DesignAddFileInput.Type;

/** Adds a design without an agent: an empty one to describe, or a copy to try something on. */
export const DesignCreateInput = Schema.Struct({
  projectId: ProjectId,
  /** Defaults to the page of the design it copies, or the first one. */
  pageId: Schema.optionalKey(CanvasPageId),
  title: DesignTitle,
  /** Defaults to the width of the design it copies, or a desktop. */
  width: Schema.optionalKey(DesignWidth),
  copyOf: Schema.optionalKey(DesignId),
  /** Defaults to the group of the design it copies. */
  group: Schema.optionalKey(DesignGroup),
});
export type DesignCreateInput = typeof DesignCreateInput.Type;

const CanvasPoint = Schema.Struct({ x: Coordinate, y: Coordinate });

/** Copies designs, files and notes of any project to a page, as they are laid out now. */
export const DesignCopyInput = Schema.Struct({
  projectId: ProjectId,
  pageId: CanvasPageId,
  ids: Schema.Array(DesignId).check(Schema.isMinLength(1), Schema.isMaxLength(DESIGN_MAX_ASSIGNED)),
  /** The top left corner of the copies. Null keeps their place where it is free. */
  at: Schema.NullOr(CanvasPoint),
  /** Copies this saved revision of a single design instead of the one that shows. */
  revision: Schema.optionalKey(Schema.Int),
});
export type DesignCopyInput = typeof DesignCopyInput.Type;

/** The copies, in the order of `ids`. */
export const DesignCopyResult = Schema.Struct({ ids: Schema.Array(DesignId) });
export type DesignCopyResult = typeof DesignCopyResult.Type;

export const DesignAddNoteInput = Schema.Struct({
  projectId: ProjectId,
  pageId: CanvasPageId,
  note: DesignNote,
  x: Coordinate,
  y: Coordinate,
});
export type DesignAddNoteInput = typeof DesignAddNoteInput.Type;

export const DESIGN_ELEMENT_MARK_LENGTH = 120;
const ElementText = Schema.String.check(Schema.isMaxLength(20_000));
const StyleName = Schema.String.check(Schema.isPattern(/^-{0,2}[a-z][a-z0-9-]{0,80}$/i));

/**
 * One change to an element of a drawn page, made without an agent. The server finds the element in
 * the page's source by `path`, and refuses when `tag` or `mark` say that it is a different one,
 * which is what an element that a script of the page added or moved looks like.
 */
export const DesignElementEdit = Schema.Struct({
  /** Which child element to take at each step, from the body down. */
  path: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).check(
    Schema.isMaxLength(200),
  ),
  tag: Schema.String.check(Schema.isMaxLength(80)),
  mark: Schema.String.check(Schema.isMaxLength(DESIGN_ELEMENT_MARK_LENGTH)),
  /** How many elements its parent holds, which tells apart siblings that say the same. */
  siblings: Schema.Int,
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("style"),
      /** Inline styles by CSS name; null takes one away. */
      style: Schema.Record(
        StyleName,
        Schema.NullOr(Schema.String.check(Schema.isMaxLength(2_000))),
      ),
    }),
    Schema.Struct({
      type: Schema.Literal("text"),
      /** Which child node holds the text. */
      index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      was: ElementText,
      text: ElementText,
    }),
    Schema.Struct({
      type: Schema.Literal("attribute"),
      name: Schema.Literals(["src", "alt", "href"]),
      value: Schema.String.check(Schema.isMaxLength(4_000)),
    }),
    Schema.Struct({
      type: Schema.Literals(["delete", "duplicate", "move-up", "move-down"]),
    }),
  ]),
});
export type DesignElementEdit = typeof DesignElementEdit.Type;
export type DesignElementChange = DesignElementEdit["change"];

export const DesignEditInput = Schema.Struct({
  projectId: ProjectId,
  id: DesignId,
  /** What the user was looking at. Refused when another one shows by now. */
  revision: Schema.Int,
  edit: DesignElementEdit,
});
export type DesignEditInput = typeof DesignEditInput.Type;

export const DesignImageInput = Schema.Struct({
  projectId: ProjectId,
  id: DesignId,
  /** Pixels of the picture for each CSS pixel. */
  scale: Schema.Literals([1, 2]),
});
export type DesignImageInput = typeof DesignImageInput.Type;

export const DesignImageResult = Schema.Struct({
  /** Base64. */
  png: Schema.String,
  /** False when the page is taller than a picture can be. */
  complete: Schema.Boolean,
});
export type DesignImageResult = typeof DesignImageResult.Type;

/** Saves the page a browser tab shows, as an editable copy. */
export const DesignCaptureInput = Schema.Struct({
  projectId: ProjectId,
  /** The browser the tab is in. */
  threadId: ThreadId,
  tabId: TrimmedNonEmptyString,
  /** Defaults to the first page. */
  pageId: Schema.optionalKey(CanvasPageId),
  title: Schema.optionalKey(DesignTitle),
});
export type DesignCaptureInput = typeof DesignCaptureInput.Type;

export const DesignAddResult = Schema.Struct({ design: Design });
export type DesignAddResult = typeof DesignAddResult.Type;

export const DesignAssignInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  /** Where the request was made, and so where the agent draws unless it names another page. */
  pageId: CanvasPageId,
  /** Empty for the whole page; null takes the agent off it, which leaves its thread alone. */
  designIds: Schema.NullOr(Schema.Array(DesignId).check(Schema.isMaxLength(DESIGN_MAX_ASSIGNED))),
});
export type DesignAssignInput = typeof DesignAssignInput.Type;

export class DesignError extends Schema.TaggedError<DesignError>()("DesignError", {
  message: Schema.String,
  designId: Schema.optional(DesignId),
  cause: Schema.optional(Schema.Defect()),
}) {}
