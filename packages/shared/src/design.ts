import type { Design, DesignFile, DesignTokens } from "@t3tools/contracts/design";

import { DESIGN_HIT_METHOD, DESIGN_HIT_RESULT_METHOD } from "./htmlRender/protocol.ts";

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

/** A picture keeps its shape at any width; a page is as tall as it was measured. */
export function designHeight(
  design: Pick<Design, "file" | "width"> & { readonly height: number },
): number {
  const { file, width, height } = design;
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

export interface DesignElement {
  readonly tag: string;
  readonly selector: string;
  readonly text: string;
  readonly html: string;
  readonly rect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export function designHitMessage(id: number, x: number, y: number) {
  return { jsonrpc: "2.0", method: DESIGN_HIT_METHOD, params: { id, x, y } } as const;
}

/** The page answers, and a page script can answer anything, so every field is checked. */
export function readDesignHit(
  data: unknown,
): { readonly id: number; readonly element: DesignElement | null } | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== DESIGN_HIT_RESULT_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const { id, element } = params as Record<string, unknown>;
  if (typeof id !== "number") return undefined;
  if (typeof element !== "object" || element === null) return { id, element: null };
  const { tag, selector, text, html, rect } = element as Record<string, unknown>;
  if (
    typeof tag !== "string" ||
    typeof selector !== "string" ||
    typeof text !== "string" ||
    typeof html !== "string" ||
    typeof rect !== "object" ||
    rect === null
  ) {
    return { id, element: null };
  }
  const { x, y, width, height } = rect as Record<string, unknown>;
  if (![x, y, width, height].every(Number.isFinite)) return { id, element: null };
  return {
    id,
    element: {
      tag: tag.slice(0, 80),
      selector: selector.slice(0, 1000),
      text: text.slice(0, 200),
      html: html.slice(0, 4000),
      rect: { x, y, width, height } as DesignElement["rect"],
    },
  };
}
