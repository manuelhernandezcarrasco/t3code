import type {
  Design,
  DESIGN_ELEMENT_MARK_LENGTH,
  DesignFile,
  DesignNote,
  DesignTokens,
} from "@t3tools/contracts/design";

import {
  DESIGN_ANSWER_METHOD,
  DESIGN_ASK_METHOD,
  DESIGN_OPEN_METHOD,
} from "./htmlRender/protocol.ts";

export const DESIGN_PUT_TOOL_NAME = "design_put";

export const DESIGN_DEVICES = { desktop: 1440, tablet: 820, phone: 390 } as const;
export type DesignDevice = keyof typeof DESIGN_DEVICES;

const DESIGN_GAP = 80;
const DESIGN_ROW_GAP = 280;
/** Three desktop pages, so a group with many variants still shows at a readable size. */
const DESIGN_LINE_WIDTH = 3 * DESIGN_DEVICES.desktop + 2 * DESIGN_GAP;

/** Wide enough to read next to a page, and small enough that a photo does not cover the canvas. */
const FILE_MIN_WIDTH = 160;
const FILE_MAX_WIDTH = DESIGN_DEVICES.desktop;
/** A file with no picture to show. */
const FILE_CARD = { width: 480, height: 144 };

/** How large a file lands on the canvas. */
export function designFileSize(file: Pick<DesignFile, "width" | "height">) {
  if (file.width === null || file.height === null) return FILE_CARD;
  const width = Math.min(FILE_MAX_WIDTH, Math.max(FILE_MIN_WIDTH, file.width));
  return { width, height: Math.max(1, Math.round((width * file.height) / file.width)) };
}

export const DESIGN_NOTE_WIDTH = 480;
/** In canvas pixels, and large, as a canvas is mostly read from far away. */
export const DESIGN_NOTE_TEXT = { size: 28, line: 40, padding: 32 } as const;

/** About how tall a note is, until a client draws it. */
function noteHeight(note: DesignNote, width: number) {
  const { size, line, padding } = DESIGN_NOTE_TEXT;
  const perLine = Math.max(4, Math.floor((width - 2 * padding) / (size * 0.52)));
  const lines = note.text
    .split("\n")
    .reduce((total, text) => total + Math.max(1, Math.ceil(text.length / perLine)), 0);
  return Math.max(160, lines * line + 2 * padding);
}

/**
 * A picture keeps its shape at any width, and a note fits its words; a page is as tall as it was
 * measured.
 */
export function designHeight(
  design: Pick<Design, "file" | "note" | "width"> & { readonly height: number },
): number {
  const { file, note, width, height } = design;
  if (note !== null) return noteHeight(note, width);
  return file === null || file.width === null || file.height === null
    ? height
    : Math.max(1, Math.round((width * file.height) / file.width));
}

export interface DesignBox {
  readonly group: string | null;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const overlaps = (a: Omit<DesignBox, "group">, b: DesignBox) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

const rightOf = (designs: ReadonlyArray<DesignBox>) =>
  Math.max(...designs.map((design) => design.x + design.width));
const below = (designs: ReadonlyArray<DesignBox>) =>
  Math.max(...designs.map((design) => design.y + design.height)) + DESIGN_ROW_GAP;

/**
 * A variant goes to the right of its group, or onto a new line of it once the line is full; a new
 * group starts below everything.
 */
export function placeDesign(
  existing: ReadonlyArray<DesignBox>,
  group: string | null,
  size: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } {
  if (existing.length === 0) return { x: 0, y: 0 };
  const row = existing.filter((design) => design.group === group);
  if (row.length === 0) {
    return { x: Math.min(...existing.map((design) => design.x)), y: below(existing) };
  }
  const left = Math.min(...row.map((design) => design.x));
  const lastY = Math.max(...row.map((design) => design.y));
  const line = row.filter((design) => design.y === lastY);
  const next = { x: rightOf(line) + DESIGN_GAP, y: lastY };
  const spots = [
    ...(next.x + size.width - left <= DESIGN_LINE_WIDTH ? [next] : []),
    { x: left, y: below(row) },
  ];
  return (
    spots.find((spot) => !existing.some((design) => overlaps({ ...spot, ...size }, design))) ?? {
      x: rightOf(existing) + DESIGN_GAP,
      y: lastY,
    }
  );
}

/** Where copies go as one block: where it was when that is free, else the next free place beside it. */
export function placeCopies(
  existing: ReadonlyArray<DesignBox>,
  block: Omit<DesignBox, "group">,
): { readonly x: number; readonly y: number } {
  for (let step = 0; step <= 12; step += 1) {
    const x = block.x + step * (block.width + DESIGN_GAP);
    if (!existing.some((design) => overlaps({ ...block, x }, design))) return { x, y: block.y };
  }
  return { x: block.x, y: below(existing) };
}

/** Reading order: lines from top to bottom, and each line from left to right. */
function inReadingOrder<T extends DesignBox>(designs: ReadonlyArray<T>): ReadonlyArray<T> {
  const lines: T[][] = [];
  for (const design of [...designs].sort((a, b) => a.y - b.y)) {
    const line = lines.at(-1);
    const first = line?.[0];
    if (line && first && design.y < first.y + first.height / 2) line.push(design);
    else lines.push([design]);
  }
  return lines.flatMap((line) => line.sort((a, b) => a.x - b.x));
}

/** Groups below each other, in the order they already read on the canvas. */
export function tidyDesigns<T extends DesignBox>(
  designs: ReadonlyArray<T>,
): ReadonlyArray<{ readonly design: T; readonly x: number; readonly y: number }> {
  const groups = new Map<string | null, T[]>();
  for (const design of inReadingOrder(designs)) {
    const group = groups.get(design.group);
    if (group === undefined) groups.set(design.group, [design]);
    else group.push(design);
  }
  let y = 0;
  return [...groups.values()].flatMap((group) => {
    let x = 0;
    let lineHeight = 0;
    const placed = group.map((design) => {
      if (x > 0 && x + design.width > DESIGN_LINE_WIDTH) {
        x = 0;
        y += lineHeight + DESIGN_ROW_GAP;
        lineHeight = 0;
      }
      const at = { design, x, y };
      x += design.width + DESIGN_GAP;
      lineHeight = Math.max(lineHeight, design.height);
      return at;
    });
    y += lineHeight + DESIGN_ROW_GAP;
    return placed;
  });
}

const DESIGN_URL_PREFIX = "t3-design:";

/** What a comment on a design gives as its page, so the agent knows which design to change. */
export const designPageUrl = (designId: string) => `${DESIGN_URL_PREFIX}${designId}`;

/** The designs, files and notes a text names, such as copied ones. */
export const designIdsIn = (text: string): ReadonlyArray<string> => [
  ...new Set([...text.matchAll(/t3-design:(design:[0-9a-f-]{36})/g)].flatMap(([, id]) => id ?? [])),
];

/** What a request about no screen in particular gives as its page. */
export const DESIGN_CANVAS_URL = `${DESIGN_URL_PREFIX}canvas`;

/** What each list keeps after merging; the rest is noise next to a page's main styles. */
const TOKEN_LIMITS = { colors: 24, type: 12, radii: 8, shadows: 6 } as const;

function mergeUses<T extends { readonly uses: number }>(
  lists: ReadonlyArray<ReadonlyArray<T>>,
  keyOf: (token: T) => string,
  limit: number,
): ReadonlyArray<T> {
  const merged = new Map<string, T>();
  for (const token of lists.flat()) {
    const key = keyOf(token);
    const known = merged.get(key);
    merged.set(
      key,
      known === undefined ? token : { ...token, ...known, uses: known.uses + token.uses },
    );
  }
  return [...merged.values()].sort((a, b) => b.uses - a.uses).slice(0, limit);
}

/** One design system out of the styles of every screen saved from the app. */
export function mergeDesignTokens(captures: ReadonlyArray<DesignTokens>): DesignTokens | null {
  if (captures.length === 0) return null;
  const names = new Map(
    captures.flatMap(({ colors }) =>
      colors.flatMap(({ name, value }) => (name === null ? [] : [[value, name] as const])),
    ),
  );
  return {
    colors: mergeUses(
      captures.map(({ colors }) => colors),
      ({ role, value }) => `${role} ${value}`,
      TOKEN_LIMITS.colors,
    ).map((color) => ({ ...color, name: color.name ?? names.get(color.value) ?? null })),
    type: mergeUses(
      captures.map(({ type }) => type),
      ({ family, size, weight, lineHeight }) => [family, size, weight, lineHeight].join(" "),
      TOKEN_LIMITS.type,
    ),
    radii: mergeUses(
      captures.map(({ radii }) => radii),
      ({ value }) => value,
      TOKEN_LIMITS.radii,
    ),
    shadows: mergeUses(
      captures.map(({ shadows }) => shadows),
      ({ value }) => value,
      TOKEN_LIMITS.shadows,
    ),
  };
}

/** In CSS pixels of the page. */
export interface DesignRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** An element of a design's page, as the page itself describes it. */
export interface DesignElement {
  readonly tag: string;
  readonly selector: string;
  readonly text: string;
  readonly html: string;
  readonly rect: DesignRect;
  /** Which child element to take at each step, from the body down. */
  readonly path: ReadonlyArray<number>;
  /** Tells it from another element that took its place. */
  readonly mark: string;
  /** What it sits in, outermost first. */
  readonly parents: ReadonlyArray<string>;
  /** How many elements share its parent, and how many it holds. */
  readonly siblings: number;
  readonly children: number;
  /** The text to edit: the one pointed at, or its only one. */
  readonly textNode: { readonly index: number; readonly text: string } | null;
  /** Computed values of `DESIGN_STYLE_NAMES`. */
  readonly styles: Readonly<Record<string, string>>;
}

/** What the canvas asks a page for. Styles are the ones it can show and change. */
export const DESIGN_STYLE_NAMES = [
  "display",
  "flex-direction",
  "justify-content",
  "align-items",
  "gap",
  "width",
  "height",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "color",
  "background-color",
  "background-image",
  "border-top-width",
  "border-top-style",
  "border-top-color",
  "border-radius",
  "box-shadow",
  "opacity",
] as const;

// Only its type is imported: each page loads this file, and the schemas are 90 kB.
const MARK_LENGTH: typeof DESIGN_ELEMENT_MARK_LENGTH = 120;

/** What an element says, or the start of its address when it is a picture. */
export const designElementMark = (text: string, src: string | null) =>
  (text.replace(/\s+/g, " ").trim() || (src ?? "")).slice(0, MARK_LENGTH);

export type DesignQuestion =
  | { readonly type: "at"; readonly x: number; readonly y: number }
  | { readonly type: "path"; readonly path: ReadonlyArray<number> }
  /** Shows styles until the page loads again, on top of what the source says. */
  | {
      readonly type: "try-style";
      readonly path: ReadonlyArray<number>;
      readonly style: Readonly<Record<string, string | null>>;
    }
  /** Lets the user type in the page, and answers when they are done. */
  | {
      readonly type: "edit-text";
      readonly path: ReadonlyArray<number>;
      readonly index: number;
    }
  | { readonly type: "markup"; readonly path: ReadonlyArray<number> };

export interface DesignAnswer {
  readonly id: number;
  readonly element: DesignElement | null;
  /** For `edit-text`, what the user left there, or null when they cancelled; for `markup`, the HTML. */
  readonly text: string | null;
}

export function designAskMessage(id: number, question: DesignQuestion) {
  return { jsonrpc: "2.0", method: DESIGN_ASK_METHOD, params: { id, question } } as const;
}

const MAX_ANSWER_TEXT = 1_000_000;
const MAX_EDIT_TEXT = 20_000;

const record = (value: unknown) =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;

function readElement(value: unknown): DesignElement | null {
  const element = record(value);
  const rect = record(element?.rect);
  if (element === undefined || rect === undefined) return null;
  const { tag, selector, text, html, mark, path, parents, siblings, children, textNode, styles } =
    element;
  const { x, y, width, height } = rect;
  if (
    typeof tag !== "string" ||
    typeof selector !== "string" ||
    typeof text !== "string" ||
    typeof html !== "string" ||
    typeof mark !== "string" ||
    !Array.isArray(path) ||
    path.length > 200 ||
    !path.every((step) => Number.isSafeInteger(step) && step >= 0) ||
    ![x, y, width, height].every(Number.isFinite)
  ) {
    return null;
  }
  const computed = record(styles) ?? {};
  const node = record(textNode);
  return {
    tag: tag.slice(0, 80),
    selector: selector.slice(0, 1000),
    text: text.slice(0, 200),
    html: html.slice(0, 4000),
    rect: { x, y, width, height } as DesignRect,
    path: path as ReadonlyArray<number>,
    mark: mark.slice(0, MARK_LENGTH),
    parents: Array.isArray(parents)
      ? parents.slice(-40).map((parent) => String(parent).slice(0, 80))
      : [],
    siblings: count(siblings),
    children: count(children),
    textNode:
      node !== undefined && typeof node.text === "string" && node.text.length <= MAX_EDIT_TEXT
        ? { index: count(node.index), text: node.text }
        : null,
    styles: Object.fromEntries(
      DESIGN_STYLE_NAMES.map((name) => [name, String(computed[name] ?? "").slice(0, 2000)]),
    ),
  };
}

/** The page answers, and a page script can answer anything, so every field is checked. */
export function readDesignAnswer(data: unknown): DesignAnswer | undefined {
  const message = record(data);
  if (message?.jsonrpc !== "2.0" || message.method !== DESIGN_ANSWER_METHOD) return undefined;
  const { id, element, text } = record(message.params) ?? {};
  if (typeof id !== "number") return undefined;
  return {
    id,
    element: readElement(element),
    text: typeof text === "string" && text.length <= MAX_ANSWER_TEXT ? text : null,
  };
}

/** The design a link on a page leads to, once the user follows it. */
export function readDesignLink(data: unknown): string | undefined {
  const message = record(data);
  if (message?.jsonrpc !== "2.0" || message.method !== DESIGN_OPEN_METHOD) return undefined;
  const { url } = record(message.params) ?? {};
  return typeof url === "string" ? designIdsIn(url)[0] : undefined;
}
