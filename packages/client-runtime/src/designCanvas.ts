import { type CanvasPageId, type ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasPage, Design, DesignAgent, DesignTokens } from "@t3tools/contracts/design";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import type { ProjectScript } from "@t3tools/contracts/project";
import {
  DESIGN_CANVAS_URL,
  DESIGN_DEVICES,
  type DesignBox,
  type DesignDevice,
  type DesignElement,
  designPageUrl,
} from "@t3tools/shared/design";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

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
/** A picture costs only its pixels, so a whole mood board can show. */
const MAX_LIVE_FILES = 150;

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
  boxes: ReadonlyArray<Box & { readonly id: string; readonly isFile: boolean }>,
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
  const closest = boxes
    .filter((box) => overlaps(box, near))
    .sort((a, b) => distance(a) - distance(b));
  return [
    ...closest.filter(({ isFile }) => !isFile).slice(0, MAX_LIVE_DESIGNS),
    ...closest.filter(({ isFile }) => isFile).slice(0, MAX_LIVE_FILES),
  ].map((box) => box.id);
}

const FILE_GAP = 40;
/** Room for a file's name when zoomed out. */
const FILE_ROW_GAP = 80;

/** Files added together, in rows about as wide as they are tall, from their top left corner. */
export function arrangeDesignFiles(sizes: ReadonlyArray<Size>): ReadonlyArray<Box> {
  const columns = Math.ceil(Math.sqrt(sizes.length));
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  return sizes.map((size, index) => {
    if (index > 0 && index % columns === 0) {
      x = 0;
      y += rowHeight + FILE_ROW_GAP;
      rowHeight = 0;
    }
    const box = { ...size, x, y };
    x += size.width + FILE_GAP;
    rowHeight = Math.max(rowHeight, size.height);
    return box;
  });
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
  readonly ids: ReadonlyArray<string>;
}

/** A group's name sits above its leftmost, topmost corner. */
export function designRows(
  boxes: ReadonlyArray<DesignBox & { readonly id: string }>,
): ReadonlyArray<DesignRow> {
  const rows = new Map<string, DesignRow>();
  for (const { id, group, x, y } of boxes) {
    if (group === null) continue;
    const row = rows.get(group);
    rows.set(group, {
      group,
      x: Math.min(x, row?.x ?? x),
      y: Math.min(y, row?.y ?? y),
      ids: [...(row?.ids ?? []), id],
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

/** Owns the browser tabs and terminals the project's app runs in on T3 Design. No thread has it. */
export const designAppThreadId = (projectId: ProjectId) => ThreadId.make(`design:${projectId}`);

/**
 * The agent a request goes to unless the user picks one: an agent already working on exactly these
 * designs, the one shown first. Null starts a new agent, so different screens move side by side.
 */
export function designRequestAgent(
  agents: ReadonlyArray<DesignAgent>,
  designs: ReadonlyArray<Pick<Design, "id">>,
  pageId: CanvasPageId,
  shown: ThreadId | null,
): ThreadId | null {
  const about = new Set<string>(designs.map(({ id }) => id));
  const matching = agents.filter(
    (agent) =>
      agent.designIds.length === about.size &&
      agent.designIds.every((id) => about.has(id)) &&
      (about.size > 0 || agent.pageId === pageId),
  );
  if (matching.some(({ threadId }) => threadId === shown)) return shown;
  return about.size === 0 ? null : (matching.at(-1)?.threadId ?? null);
}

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

/** For one of several agents that each redraw their own copy of a design at the same time. */
export function designCopyRequest(input: {
  readonly index: number;
  readonly count: number;
  readonly direction: string;
}): string {
  const direction = input.direction.trim();
  return [
    `This design is your copy of a screen that ${input.count} agents redraw at the same time. Redraw it as idea ${input.index} of ${input.count}: keep what the screen is for and what it says, and take a direction in layout, type and mood that is clearly your own.`,
    ...(direction === "" ? [] : [`Direction: ${direction}`]),
  ].join("\n\n");
}

export const DESIGN_SCREENS_REQUEST =
  "Save this project's main screens to the design canvas. Start the app if it is not running, open each screen in the preview browser at 1440 px wide, and save it with design_capture. Give related screens one group. Do not redraw them.";

export const DESIGN_SYSTEM_REQUEST =
  "Draw this project's design system as one sheet on the design canvas, titled \"Design system\". Take the colors, type, radii and shadows from the `system` in design_list and from the project's own tokens, and show its buttons, inputs, cards and other shared components in their real states. Look at the saved screens with design_read first. Do not invent a new style.";

const isFile = ({ file }: Design) => file !== null;
/** Neither a file nor a note, so it is a page that can be built, edited and drawn again. */
export const isDrawnDesign = ({ file, note }: Design) => file === null && note === null;

/** How a copied selection reads anywhere else, which pasting on a canvas finds the designs by. */
export const designReferences = (designs: ReadonlyArray<Design>) =>
  designs.map((design) => `${designName(design)} (${designPageUrl(design.id)})`).join("\n");

/** What to call it in a list: a note goes by its first words. */
export const designName = ({ note, title }: Design) =>
  note?.text.trim().split("\n", 1)[0]?.slice(0, 80) || title;

export function designBuildRequest(selected: ReadonlyArray<Design>, note: string): string {
  const designs = selected.filter(isDrawnDesign);
  return [
    `Build ${nameDesigns(designs)} in this project. Look at ${
      designs.length === 1 ? "it" : "each of them"
    } with design_read first. Use the project's own components, tokens and conventions, and match the design's layout, type, spacing and copy.`,
    ...(note.trim() === "" ? [] : [note.trim()]),
  ].join("\n\n");
}

function designScope(
  page: CanvasPage,
  selected: ReadonlyArray<Design>,
  element: DesignElement | null,
): string {
  const designs = selected.filter(isDrawnDesign);
  const files = selected.filter(isFile);
  const notes = selected.flatMap(({ note }) => (note === null || !note.text.trim() ? [] : [note]));
  const pageRef = `the canvas page "${page.name}" (${page.id})`;
  if (selected.length === 0) {
    return [
      `This is about ${pageRef}. design_list with that pageId shows what is on it.`,
      "Draw anything new on that page. Other agents may be working on some of the designs.",
    ].join(" ");
  }
  const subject =
    element === null ? nameDesigns(designs) : `the element below in ${nameDesigns(designs)}`;
  return [
    ...(designs.length === 0 ? [] : [`This is about ${subject}.`]),
    ...(files.length === 0
      ? []
      : [
          `Work from ${files.length === 1 ? "this file" : "these files"} on the canvas: ${nameDesigns(files)}. Open each with design_read first. To show one in a design, use its t3-design: address as the URL. Leave the files themselves as they are.`,
        ]),
    ...notes.map(({ text }) => `A sticky note the user picked with it says: "${text.trim()}".`),
    `Draw anything new on ${pageRef}.`,
    "Leave other designs on the canvas as they are; other agents may be working on them.",
  ].join(" ");
}

/** A request about designs, in the shape the composer already sends for a comment on a web page. */
export function designAnnotation(input: {
  readonly id: string;
  readonly createdAt: string;
  /** The page the user is looking at. */
  readonly page: CanvasPage;
  readonly designs: ReadonlyArray<Design>;
  readonly element: DesignElement | null;
  readonly comment: string;
}): PreviewAnnotationPayload {
  const [design] = input.designs;
  const pageUrl = design === undefined ? DESIGN_CANVAS_URL : designPageUrl(design.id);
  const pageTitle =
    design === undefined ? input.page.name : input.designs.map(({ title }) => title).join(", ");
  return {
    id: input.id,
    pageUrl,
    pageTitle,
    comment: [input.comment, designScope(input.page, input.designs, input.element)]
      .filter((part) => part !== "")
      .join("\n\n"),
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

const decodePackageJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      packageManager: Schema.optionalKey(Schema.String),
      scripts: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
);
const APP_SCRIPT = /^(?:dev|start|serve|web|storybook)(?::[\w.-]+)?$/;
const MAX_APP_SCRIPTS = 5;

/** The scripts of a `package.json` that start an app, for a project that set up none in T3 Code. */
export function designAppScripts(packageJson: string): ReadonlyArray<ProjectScript> {
  const { packageManager, scripts } = Option.getOrElse(decodePackageJson(packageJson), () => ({
    packageManager: undefined,
    scripts: undefined,
  }));
  const runner = /^(?:pnpm|yarn|bun)(?=@)/.exec(packageManager ?? "")?.[0] ?? "npm";
  return Object.keys(scripts ?? {})
    .filter((name) => APP_SCRIPT.test(name))
    .slice(0, MAX_APP_SCRIPTS)
    .map((name) => ({
      id: `package-${name}`,
      name,
      command: `${runner} run ${name}`,
      icon: "play",
      runOnWorktreeCreate: false,
    }));
}

export type DesignTokenFormat = "css" | "tailwind" | "json";

const numberedName = (prefix: string, index: number) => `${prefix}-${index + 1}`;

/** The app's own style as code to paste into a project. */
export function designTokensText(system: DesignTokens, format: DesignTokenFormat): string {
  const counts: Record<string, number> = {};
  const colors = new Map<string, string>();
  for (const { name, role, value } of system.colors) {
    if ([...colors.values()].includes(value)) continue;
    const number = (counts[role] = (counts[role] ?? 0) + 1);
    colors.set(name?.replace(/^--(?:color-)?/, "") ?? `${role}-${number}`, value);
  }
  const fonts = [...new Set(system.type.map(({ family }) => family))];
  const sizes = [...new Set(system.type.map(({ size }) => size))].sort(
    (a, b) => parseFloat(a) - parseFloat(b),
  );
  const groups = {
    color: [...colors],
    font: fonts.map((family, index) => [numberedName("family", index), `"${family}"`] as const),
    text: sizes.map((size, index) => [numberedName("size", index), size] as const),
    radius: system.radii.map(({ value }, index) => [numberedName("corner", index), value] as const),
    shadow: system.shadows.map(
      ({ value }, index) => [numberedName("depth", index), value] as const,
    ),
  };
  if (format === "json") {
    return `${JSON.stringify(
      Object.fromEntries(
        Object.entries(groups).map(([group, tokens]) => [group, Object.fromEntries(tokens)]),
      ),
      null,
      2,
    )}\n`;
  }
  const lines = Object.entries(groups).flatMap(([group, tokens]) =>
    tokens.map(([name, value]) => `  --${group}-${name}: ${value};`),
  );
  return `${format === "css" ? ":root" : "@theme"} {\n${lines.join("\n")}\n}\n`;
}
