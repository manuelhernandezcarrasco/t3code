import type { Design } from "@t3tools/contracts/design";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import {
  DESIGN_DEVICES,
  type DesignBox,
  type DesignDevice,
  type DesignElement,
  designPageUrl,
} from "@t3tools/shared/design";

/** Where the canvas is looking: a point `p` on it shows at `p * zoom + { x, y }`. */
export interface DesignViewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

type Box = Size & { readonly x: number; readonly y: number };

const DESIGN_MIN_ZOOM = 0.02;
const DESIGN_MAX_ZOOM = 4;
const FIT_MAX_ZOOM = 1;
/** Every live page costs memory and may animate, so only the closest ones run. */
const MAX_LIVE_DESIGNS = 24;

const clampZoom = (zoom: number) => Math.min(DESIGN_MAX_ZOOM, Math.max(DESIGN_MIN_ZOOM, zoom));

/** Zooms around a point on screen, which keeps showing the same spot. */
export function zoomDesignViewport(
  viewport: DesignViewport,
  zoom: number,
  at: { readonly x: number; readonly y: number },
): DesignViewport {
  const next = clampZoom(zoom);
  const scale = next / viewport.zoom;
  return {
    x: at.x - (at.x - viewport.x) * scale,
    y: at.y - (at.y - viewport.y) * scale,
    zoom: next,
  };
}

export function fitDesignViewport(
  boxes: ReadonlyArray<Box>,
  size: Size,
  inset: { readonly x: number; readonly top: number; readonly bottom: number },
): DesignViewport | null {
  if (boxes.length === 0 || size.width === 0 || size.height === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const width = Math.max(...boxes.map((box) => box.x + box.width)) - left;
  const height = Math.max(...boxes.map((box) => box.y + box.height)) - top;
  const roomX = Math.max(1, size.width - inset.x * 2);
  const roomY = Math.max(1, size.height - inset.top - inset.bottom);
  const zoom = clampZoom(Math.min(FIT_MAX_ZOOM, roomX / width, roomY / height));
  return {
    x: inset.x + (roomX - width * zoom) / 2 - left * zoom,
    y: inset.top + (roomY - height * zoom) / 2 - top * zoom,
    zoom,
  };
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** The designs whose pages should run: on screen or one screen away, closest to the middle first. */
export function liveDesignIds(
  boxes: ReadonlyArray<Box & { readonly id: string }>,
  viewport: DesignViewport,
  size: Size,
): ReadonlyArray<string> {
  const shown = {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: size.width / viewport.zoom,
    height: size.height / viewport.zoom,
  };
  const near = {
    x: shown.x - shown.width / 2,
    y: shown.y - shown.height / 2,
    width: shown.width * 2,
    height: shown.height * 2,
  };
  const middle = { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 };
  const distance = (box: Box) =>
    Math.hypot(
      Math.max(box.x - middle.x, 0, middle.x - box.x - box.width),
      Math.max(box.y - middle.y, 0, middle.y - box.y - box.height),
    );
  return boxes
    .filter((box) => overlaps(box, near))
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, MAX_LIVE_DESIGNS)
    .map((box) => box.id);
}

export function designIdsInside(
  boxes: ReadonlyArray<Box & { readonly id: string }>,
  area: Box,
): ReadonlyArray<string> {
  return boxes.filter((box) => overlaps(box, area)).map((box) => box.id);
}

export interface DesignRow {
  readonly group: string;
  readonly x: number;
  readonly y: number;
}

/** A group's name sits above its leftmost, topmost corner. */
export function designRows(boxes: ReadonlyArray<DesignBox>): ReadonlyArray<DesignRow> {
  const rows = new Map<string, DesignRow>();
  for (const { group, x, y } of boxes) {
    if (group === null) continue;
    const row = rows.get(group);
    rows.set(group, {
      group,
      x: Math.min(x, row?.x ?? x),
      y: Math.min(y, row?.y ?? y),
    });
  }
  return [...rows.values()];
}

export const shownDesignRevision = (design: Design) =>
  design.revisions.find((saved) => saved.revision === design.revision) ?? design.revisions[0];

export const designDeviceOf = (width: number): DesignDevice | null =>
  (Object.keys(DESIGN_DEVICES) as DesignDevice[]).find(
    (device) => DESIGN_DEVICES[device] === width,
  ) ?? null;

// Everything below is written for the agent, so it stays English.

const nameDesigns = (designs: ReadonlyArray<Design>) =>
  designs.map((design) => `"${design.title}" (${designPageUrl(design.id)})`).join(", ");

export function designVariationsRequest(
  design: Design,
  options: {
    readonly count: number;
    readonly delegate: boolean;
    readonly direction: string;
  },
): string {
  const direction = options.direction.trim();
  return [
    `Draw ${options.count} variations of "${design.title}" next to it on the design canvas${
      design.group === null ? "" : `, in the group "${design.group}"`
    }, ${design.width}px wide. Keep what the screen is for and what it says. Make each one a different idea in layout, type and mood.`,
    ...(direction === "" ? [] : [`Direction: ${direction}`]),
    ...(options.delegate
      ? [
          "Give each variation to its own subagent with delegate_task and let them work at the same time. Tell each one the design to start from, the group, and a direction the others do not have. They draw on this same canvas.",
        ]
      : []),
  ].join("\n\n");
}

export function designBuildRequest(designs: ReadonlyArray<Design>, note: string): string {
  return [
    `Build ${nameDesigns(designs)} in this project. Look at ${
      designs.length === 1 ? "it" : "each of them"
    } with design_read first. Use the project's own components, tokens and conventions, and match the design's layout, type, spacing and copy.`,
    ...(note.trim() === "" ? [] : [note.trim()]),
  ].join("\n\n");
}

/** A request about designs, in the shape the composer already sends for a comment on a web page. */
export function designAnnotation(input: {
  readonly id: string;
  readonly createdAt: string;
  readonly designs: ReadonlyArray<Design>;
  readonly element: DesignElement | null;
  readonly comment: string;
}): PreviewAnnotationPayload {
  const [design] = input.designs;
  const pageUrl = design === undefined ? "" : designPageUrl(design.id);
  const pageTitle = input.designs.map(({ title }) => title).join(", ");
  return {
    id: input.id,
    pageUrl,
    pageTitle,
    comment:
      input.designs.length > 1
        ? `${input.comment}\n\nThis is about ${nameDesigns(input.designs)}.`
        : input.comment,
    elements:
      input.element === null
        ? []
        : [
            {
              id: input.id,
              element: {
                pageUrl,
                pageTitle,
                tagName: input.element.tag,
                selector: input.element.selector,
                htmlPreview: input.element.html,
                componentName: null,
                source: null,
                stack: [],
                styles: "",
                pickedAt: input.createdAt,
              },
              rect: input.element.rect,
            },
          ],
    regions: [],
    strokes: [],
    styleChanges: [],
    screenshot: null,
    createdAt: input.createdAt,
  };
}
