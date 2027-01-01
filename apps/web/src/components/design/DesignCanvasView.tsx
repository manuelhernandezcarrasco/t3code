import {
  type DesignBounds,
  designBounds,
  type DesignGuide,
  measureDesigns,
  snapDesigns,
  snapDesignWidth,
} from "@t3tools/client-runtime/design-arrange";
import {
  designIdsInside,
  designRows,
  type DesignViewport,
  fitDesignViewport,
  isDrawnDesign,
  liveDesignIds,
  shownDesignRevision,
  zoomDesignViewport,
} from "@t3tools/client-runtime/design-canvas";
import type { ContextMenuItem, ContextMenuSource } from "@t3tools/contracts/ipc";
import {
  type CanvasPage,
  type Design,
  DESIGN_FILE_MIN_WIDTH,
  DESIGN_MAX_WIDTH,
  DESIGN_MIN_WIDTH,
  DESIGN_NOTE_MAX_LENGTH,
} from "@t3tools/contracts/design";
import { type DesignElement, designHeight, placeDesign, tidyDesigns } from "@t3tools/shared/design";
import { formatModelSlugName } from "@t3tools/shared/model";
import { plural, T, useGT } from "gt-react";
import {
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useStore } from "zustand";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { textDirection } from "~/textDirection";
import { formatShortTimestamp } from "~/timestampFormat";

import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { designClipboardStore } from "./designClipboardStore";
import { DesignElementPanel } from "./DesignElementPanel";
import { DesignFrame } from "./DesignFrame";
import { DesignGuides } from "./DesignGuides";
import { DesignLayers } from "./DesignLayers";
import { DesignPreview } from "./DesignPreview";
import { DesignProperties } from "./DesignProperties";
import { DesignRequestBar } from "./DesignRequestBar";
import { DesignShortcuts } from "./DesignShortcuts";
import { DesignToolbar, type DesignTool } from "./DesignToolbar";
import type { DesignViewportState, DesignViewportStore } from "./designViewportStore";
import type { CanvasPages } from "./useCanvasPages";
import { type PlacedDesign, useDesignActions } from "./useDesignActions";
import type { DesignAgentView } from "./useDesignAgents";
import type { DesignCanvasSource } from "./useDesignCanvas";
import { useDesignElement } from "./useDesignElement";
import type { DesignFilesPlace, useDesignFiles } from "./useDesignFiles";

interface Point {
  readonly x: number;
  readonly y: number;
}

type Gesture =
  | {
      readonly kind: "pan";
      readonly from: Point;
      readonly origin: Point;
      readonly tap: string | null;
    }
  | {
      readonly kind: "press";
      readonly from: Point;
      /** What was pressed: a design, or all designs of a group by its name. */
      readonly ids: ReadonlyArray<string>;
      readonly add: boolean;
    }
  | {
      readonly kind: "move";
      readonly from: Point;
      readonly ids: ReadonlyArray<string>;
      readonly box: DesignBounds;
      readonly around: ReadonlyArray<DesignBounds>;
    }
  | { readonly kind: "marquee"; readonly from: Point; readonly kept: ReadonlyArray<string> }
  | { readonly kind: "resize"; readonly from: Point; readonly box: PlacedDesign }
  | {
      readonly kind: "pinch";
      readonly distance: number;
      readonly middle: Point;
      readonly start: DesignViewport;
    };

const DRAG_THRESHOLD_PX = 4;
const SNAP_PX = 6;
/** Below this, a label would cover the page on the line above. */
const LABEL_ZOOM = 0.15;
const DOT_SPACING = 24;
const FIT_INSET = { x: 32, top: 56, bottom: 72 };
const SELECTION_INSET = { x: 32, top: 56, bottom: 232 };
/** Keeps designs clear of the lists and properties, where there is room beside them. */
const LISTS_WIDTH = 240;
const LISTS_INSET_MIN_WIDTH = 640;
const PROPERTIES_WIDTH = 256;
const PROPERTIES_MIN_WIDTH = 720;
const PROPERTIES_INSET_MIN_WIDTH = 1000;

const TOOL_KEYS: Readonly<Record<string, DesignTool>> = {
  v: "select",
  h: "hand",
  c: "comment",
  p: "interact",
};
const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

const NO_AGENTS: ReadonlyArray<DesignAgentView> = [];
const NO_GUIDES: ReadonlyArray<DesignGuide> = [];

const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

const boxBetween = (a: Point, b: Point): DesignBounds => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

const isTyping = (target: EventTarget) =>
  isElementOfAnyWindow(target) &&
  target.closest("input, textarea, [contenteditable]:not([contenteditable='false'])") !== null;

/** React also sends events here from menus and dialogs, which draw outside. */
const isOnCanvas = (event: {
  readonly currentTarget: EventTarget & Element;
  readonly target: EventTarget;
}) => isElementOfAnyWindow(event.target) && event.currentTarget.contains(event.target);

const SVG_MARKUP = /^<svg[\s>][\s\S]*<\/svg>$/i;
const HTML_MARKUP = /^<(?:!doctype\s|[a-z][\w-]*[\s>])[\s\S]*<\/[a-z][\w-]*>$/i;

/** Markup from the clipboard as the file it would be, or null for plain words. */
function markupFile(text: string): File | null {
  if (SVG_MARKUP.test(text)) {
    // A picture of its own needs the namespace that markup inside a page leaves out.
    const svg = /\sxmlns\s*=/.test(text.slice(0, text.indexOf(">")))
      ? text
      : text.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    return new File([svg], "pasted.svg", { type: "image/svg+xml" });
  }
  if (!HTML_MARKUP.test(text)) return null;
  const title = new DOMParser().parseFromString(text, "text/html").title.trim().slice(0, 80);
  return new File([text], `${title === "" ? "Pasted design" : title}.html`, { type: "text/html" });
}

type MenuAction =
  | "zoom"
  | "preview"
  | "rename"
  | "copy"
  | "cut"
  | "paste"
  | "duplicate"
  | "arrange"
  | "front"
  | "back"
  | "group"
  | "ungroup"
  | "lock"
  | "tidy"
  | `page:${string}`
  | "move"
  | "new-page"
  | "export"
  | "download-file"
  | "copy-reference"
  | "copy-html"
  | "copy-png"
  | "download-html"
  | "download-png"
  | "history"
  | `revision:${number}`
  | "beside"
  | `beside:${number}`
  | "note"
  | "select-all"
  | "fit"
  | "delete";

export function DesignCanvasView(props: {
  readonly source: DesignCanvasSource;
  readonly viewport: DesignViewportStore;
  readonly page: CanvasPage;
  readonly pageActions: CanvasPages;
  readonly files: ReturnType<typeof useDesignFiles>;
  readonly onComment: (
    designs: ReadonlyArray<Design>,
    element: DesignElement | null,
    comment: string,
  ) => void | Promise<boolean>;
  readonly onVariations: (
    design: Design,
    options: { readonly count: number; readonly delegate: boolean; readonly direction: string },
  ) => void;
  readonly onBuild: (designs: ReadonlyArray<Design>, note: string) => void;
  readonly onNew: () => void;
  readonly onOpenWorkspace?: () => void;
  /** T3 Design, where the canvas is the page and requests need no chat beside it. */
  readonly workspace?: {
    readonly agents: ReadonlyArray<DesignAgentView>;
    /** Who a request about these designs goes to. */
    readonly askControls: (designs: ReadonlyArray<Design>) => ReactNode;
    /** What floats beside the designs, above and below the list of them. */
    readonly pagesList: ReactNode;
    readonly agentsList: ReactNode;
    /** Shows until there is a design. */
    readonly empty: ReactNode;
  };
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { files, page, pageActions, source, viewport, workspace } = props;
  const { canEdit, environmentId, pages } = source;
  const designs = source.designs.filter(({ pageId }) => pageId === page.id);
  const uploads = files.uploads.filter(({ pageId }) => pageId === page.id);
  const filesRef = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tool, setTool] = useState<DesignTool>("select");
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [picks, setSelection] = useState<ReadonlyArray<string>>([]);
  const selection = picks.filter((id) => designs.some((design) => design.id === id));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [helping, setHelping] = useState(false);
  const [heights, setHeights] = useState<Readonly<Record<string, number>>>({});
  const [moving, setMoving] = useState<{
    readonly ids: ReadonlyArray<string>;
    readonly by: Point;
    /** Leaves the originals where they are. */
    readonly copy: boolean;
  } | null>(null);
  const [resizing, setResizing] = useState<{ id: string; width: number } | null>(null);
  const [guides, setGuides] = useState(NO_GUIDES);
  /** The design under the pointer while Alt is held, to measure to. */
  const [measuring, setMeasuring] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<DesignBounds | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const nudge = useRef<Point | null>(null);
  const cutIds = useStore(designClipboardStore, ({ copied }) =>
    copied?.cut === true && copied.projectId === source.projectId ? copied.ids : null,
  );
  const focusSurface = () => surfaceRef.current?.focus({ preventScroll: true });
  const tools = useDesignElement({ surfaceRef, source, onTyped: focusSurface });

  const placed = designs.map((design): PlacedDesign => {
    const revision = shownDesignRevision(design);
    const by =
      moving !== null && !moving.copy && moving.ids.includes(design.id)
        ? moving.by
        : { x: 0, y: 0 };
    const width = resizing?.id === design.id ? resizing.width : design.width;
    const attachmentId = revision?.attachmentId ?? "";
    return {
      id: design.id,
      group: design.group,
      design,
      attachmentId,
      x: design.x + by.x,
      y: design.y + by.y,
      width,
      height:
        design.note === null
          ? designHeight({
              ...design,
              width,
              height: heights[attachmentId] ?? revision?.height ?? 0,
            })
          : (heights[design.id] ?? designHeight({ ...design, width, height: 0 })),
    };
  });
  const liveKey = useStore(viewport, (at) =>
    liveDesignIds(
      placed.map((box) => ({ ...box, isFile: box.design.file !== null })),
      at,
      size,
    )
      .toSorted()
      .join("\n"),
  );
  const live = new Set(liveKey.split("\n"));
  const selected = designs.filter((design) => selection.includes(design.id));
  const chosen = placed.filter(({ id }) => selection.includes(id));
  const pickedHere =
    tools.picked !== null && selection.includes(tools.picked.id) ? tools.picked : null;
  const panning = tool === "hand" || spaceHeld;
  const showsProperties = selected.length > 0 && size.width >= PROPERTIES_MIN_WIDTH;

  const setViewport = (next: DesignViewport, fitted: DesignViewportState["fitted"] = false) =>
    viewport.setState({ x: next.x, y: next.y, zoom: next.zoom, fitted });
  const fit = (ids?: ReadonlyArray<string>) => {
    const inset = ids === undefined && workspace === undefined ? FIT_INSET : SELECTION_INSET;
    const besideLists =
      workspace !== undefined && size.width >= LISTS_INSET_MIN_WIDTH ? LISTS_WIDTH : 0;
    const besideProperties =
      ids !== undefined && size.width >= PROPERTIES_INSET_MIN_WIDTH ? PROPERTIES_WIDTH : 0;
    const next = fitDesignViewport(
      ids === undefined ? placed : placed.filter(({ id }) => ids.includes(id)),
      { width: size.width - besideLists - besideProperties, height: size.height },
      inset,
    );
    if (next !== null) setViewport({ ...next, x: next.x + besideLists }, ids ?? true);
  };
  const middle = { x: size.width / 2, y: size.height / 2 };
  const zoomBy = (factor: number, at: Point = middle) => {
    const current = viewport.getState();
    setViewport(zoomDesignViewport(current, current.zoom * factor, at));
  };
  const actualSize = () => setViewport(zoomDesignViewport(viewport.getState(), 1, middle));
  const select = (ids: ReadonlyArray<string>) => {
    setSelection(ids);
    tools.choose(null);
    tools.clearHover();
  };
  const actions = useDesignActions({
    source,
    page,
    pageActions,
    placed,
    selected,
    onSelect: select,
  });
  const tidy = () => {
    actions.tidy();
    viewport.setState({ fitted: actions.movable.length > 1 ? selection : true });
  };
  const changeTool = (next: DesignTool) => {
    setTool(next);
    tools.clearHover();
    if (next === "interact") select([]);
  };
  /** Moves the canvas only when these are out of sight, and keeps the zoom when they fit. */
  const bringIntoView = (ids: ReadonlyArray<string>) => {
    const { x, y, zoom } = viewport.getState();
    const box = designBounds(placed.filter(({ id }) => ids.includes(id)));
    const [width, height] = [box.width * zoom, box.height * zoom];
    const left = workspace !== undefined && size.width >= LISTS_INSET_MIN_WIDTH ? LISTS_WIDTH : 0;
    const right = size.width >= PROPERTIES_INSET_MIN_WIDTH ? PROPERTIES_WIDTH : 0;
    const clear = {
      x: left,
      y: 0,
      width: size.width - left - right,
      height: size.height - SELECTION_INSET.bottom,
    };
    const middle = { x: box.x * zoom + x + width / 2, y: box.y * zoom + y + height / 2 };
    const seen =
      middle.x > clear.x &&
      middle.x < clear.x + clear.width &&
      middle.y > clear.y &&
      middle.y < clear.y + clear.height;
    const isPage = placed.every(({ id }) => ids.includes(id));
    if (!isPage && seen) return viewport.setState({ fitted: false });
    if (isPage || width > clear.width || height > clear.height) return fit(ids);
    setViewport({
      x: x + clear.x + clear.width / 2 - middle.x,
      y: y + clear.y + clear.height / 2 - middle.y,
      zoom,
    });
  };

  const boundsKey = JSON.stringify([
    page.id,
    size,
    placed.map(({ x, y, width, height }) => [x, y, width, height]),
  ]);
  const reveal = pageActions.revealing;
  const fitIfFollowing = useStableCallback(
    (_bounds: string, reveal: ReadonlyArray<string> | null) => {
      if (size.width > 0 && reveal !== null) {
        // Some may have been moved to another page since.
        const revealed = designs.filter(({ id }) => reveal.includes(id)).map(({ id }) => id);
        select(revealed);
        if (revealed.length > 0) (pageActions.gently ? bringIntoView : fit)(revealed);
        if (pageActions.gently) focusSurface();
        else if (workspace !== undefined) askRef.current?.focus({ preventScroll: true });
        pageActions.revealed();
        return;
      }
      const { fitted } = viewport.getState();
      if (fitted !== false && gesture.current === null && nudge.current === null) {
        fit(fitted === true ? undefined : fitted);
      }
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the external viewport store when the panel or the designs change size
  useLayoutEffect(() => fitIfFollowing(boundsKey, reveal), [boundsKey, reveal, fitIfFollowing]);

  const addFiles = (
    added: ReadonlyArray<File>,
    at: Point | null,
    options?: { readonly gently: boolean },
  ) => {
    if (!canEdit || added.length === 0) return;
    const place: DesignFilesPlace = (block) =>
      at === null
        ? placeDesign(placed, null, block)
        : { x: at.x - block.width / 2, y: at.y - block.height / 2 };
    void files.add(page.id, added, place).then((ids) => {
      if (ids.length === 0) return;
      source.recordAdded(ids, page.id);
      // Selected, so the next request can already work from them.
      if (at === null) pageActions.reveal(ids, options);
      else select(ids);
    });
  };
  const addNote = (at: Point) =>
    void actions.addNote(at).then((id) => {
      if (id === null) return;
      select([id]);
      setWriting(id);
    });

  /** A pointer's place on screen, inside the canvas. */
  const onScreen = (event: { readonly clientX: number; readonly clientY: number }): Point => {
    const bounds = surfaceRef.current?.getBoundingClientRect();
    return { x: event.clientX - (bounds?.left ?? 0), y: event.clientY - (bounds?.top ?? 0) };
  };
  const onCanvas = (at: Point): Point => {
    const { x, y, zoom } = viewport.getState();
    return { x: (at.x - x) / zoom, y: (at.y - y) / zoom };
  };
  const designUnder = (target: EventTarget) =>
    isElementOfAnyWindow(target)
      ? (target.closest<HTMLElement>("[data-design-id]")?.dataset.designId ?? null)
      : null;
  const groupUnder = (target: EventTarget) =>
    isElementOfAnyWindow(target)
      ? (target.closest<HTMLElement>("[data-design-group]")?.dataset.designGroup ?? null)
      : null;
  const inDesign = (id: string, at: Point): Point | null => {
    const box = placed.find((design) => design.id === id);
    const point = onCanvas(at);
    return box === undefined ? null : { x: point.x - box.x, y: point.y - box.y };
  };
  const pick = (id: string, at: Point, options?: { readonly type: boolean }) => {
    const point = inDesign(id, at);
    if (point === null) return;
    void tools.elementAt(id, point).then((hit) => {
      setSelection([id]);
      tools.clearHover();
      if (canEdit && options?.type === true && hit !== null && hit.element.textNode !== null) {
        void tools.typeIn(hit);
      } else tools.choose(hit);
    });
  };
  const middleOfView = () => onCanvas(middle);

  const openMenu = async (
    targets: ReadonlyArray<Design>,
    position: Point,
    menuSource: ContextMenuSource,
    at: Point | null,
  ) => {
    const [design] = targets;
    const api = readLocalApi();
    if (!api) return;
    const only = targets.length === 1 && design !== undefined ? design : null;
    const count = targets.length;
    const drawn = targets.some(isDrawnDesign);
    const locked = targets.length > 0 && targets.every((target) => target.locked);
    const { copied } = designClipboardStore.getState();
    const canPaste = canEdit && copied?.environmentId === environmentId;
    const paste = canPaste ? [{ id: "paste" as const, label: gt`Paste here` }] : [];
    const versionLabel = (saved: Design["revisions"][number]) =>
      [
        gt`Version ${{ number: saved.revision }}`,
        ...(saved.model ? [formatModelSlugName(saved.model)] : []),
        formatShortTimestamp(saved.createdAt, timestampFormat),
      ].join(" · ");
    const items: ContextMenuItem<MenuAction>[] =
      design === undefined
        ? [
            ...paste,
            ...(canEdit
              ? [
                  { id: "note" as const, label: gt`Add a note here` },
                  { id: "tidy" as const, label: gt`Tidy up` },
                ]
              : []),
            { id: "select-all", label: gt`Select all`, separatorBefore: canEdit },
            { id: "fit", label: gt`Show everything` },
          ]
        : [
            { id: "zoom", label: gt`Zoom to selection` },
            ...(drawn ? [{ id: "preview" as const, label: gt`Preview` }] : []),
            ...(only !== null && canEdit && only.note === null
              ? [{ id: "rename" as const, label: gt`Rename` }]
              : []),
            ...(only !== null && canEdit && only.revisions.length > 1
              ? [
                  {
                    id: "history" as const,
                    label: gt`Versions`,
                    children: only.revisions.map((saved) => ({
                      id: `revision:${saved.revision}` as const,
                      label: versionLabel(saved),
                      checked: saved.revision === only.revision,
                    })),
                  },
                  {
                    id: "beside" as const,
                    label: gt`Put a version beside it`,
                    children: only.revisions.map((saved) => ({
                      id: `beside:${saved.revision}` as const,
                      label: versionLabel(saved),
                    })),
                  },
                ]
              : []),
            { id: "copy", label: gt({ context: "verb" })`Copy`, separatorBefore: true },
            ...(canEdit ? [{ id: "cut" as const, label: gt`Cut` }] : []),
            ...paste,
            ...(canEdit
              ? [
                  { id: "duplicate" as const, label: gt`Duplicate` },
                  {
                    id: "arrange" as const,
                    label: gt`Arrange`,
                    separatorBefore: true,
                    children: [
                      { id: "front" as const, label: gt`Bring to front` },
                      { id: "back" as const, label: gt`Send to back` },
                      { id: "group" as const, label: gt`Group`, separatorBefore: true },
                      ...(targets.some(({ group }) => group !== null)
                        ? [{ id: "ungroup" as const, label: gt`Ungroup` }]
                        : []),
                      ...(count > 1 ? [{ id: "tidy" as const, label: gt`Tidy up` }] : []),
                      {
                        id: "lock" as const,
                        label: locked ? gt`Unlock` : gt`Lock in place`,
                        separatorBefore: true,
                      },
                    ],
                  },
                  {
                    id: "move" as const,
                    label: gt`Move to page`,
                    children: [
                      ...pages
                        .filter(({ id }) => id !== page.id)
                        .map(({ id, name }) => ({ id: `page:${id}` as const, label: name })),
                      {
                        id: "new-page" as const,
                        label: gt`New page`,
                        separatorBefore: pages.length > 1,
                      },
                    ],
                  },
                ]
              : []),
            ...(only !== null && only.file !== null
              ? [
                  {
                    id: "download-file" as const,
                    label: gt({ context: "verb, saves a file" })`Download`,
                  },
                ]
              : []),
            {
              id: "export",
              label: gt`Copy or save as`,
              children: [
                ...(only !== null && drawn
                  ? [
                      { id: "copy-png" as const, label: gt`Copy as PNG` },
                      { id: "copy-html" as const, label: gt`Copy HTML` },
                    ]
                  : []),
                { id: "copy-reference" as const, label: gt`Copy reference for a chat` },
                ...(drawn
                  ? [
                      {
                        id: "download-png" as const,
                        label: gt`Save as PNG`,
                        separatorBefore: true,
                      },
                    ]
                  : []),
                ...(only !== null && drawn
                  ? [{ id: "download-html" as const, label: gt`Download HTML` }]
                  : []),
              ],
            },
            ...(canEdit
              ? [
                  {
                    id: "delete" as const,
                    label: targets.every(isDrawnDesign)
                      ? gt`${plural({ count }, { one: "Delete design", other: "Delete designs" })}`
                      : gt`Delete`,
                    destructive: true,
                    disabled: locked,
                    separatorBefore: true,
                  },
                ]
              : []),
          ];
    const action = await api.contextMenu.show(items, position, menuSource);
    if (action === null) return;
    switch (action) {
      case "paste":
        return actions.pasteAt(at ?? middleOfView());
      case "note":
        return addNote(at ?? middleOfView());
      case "tidy":
        return tidy();
      case "select-all":
        return select(designs.map(({ id }) => id));
      case "fit":
        return fit();
    }
    if (design === undefined) return;
    if (action.startsWith("revision:")) {
      return actions.change([{ id: design.id, revision: Number(action.slice(9)) }]);
    }
    if (action.startsWith("beside:")) {
      return void actions.copyOnto([design], { revision: Number(action.slice(7)) });
    }
    if (action.startsWith("page:") || action === "new-page") {
      const target =
        action === "new-page"
          ? await pageActions.add()
          : pages.find(({ id }) => id === action.slice("page:".length));
      if (target) actions.moveTo(target.id);
      return;
    }
    switch (action) {
      case "zoom":
        return fit(targets.map(({ id }) => id));
      case "preview":
        return setPreviewing(targets.find(isDrawnDesign)?.id ?? null);
      case "rename":
        return setRenaming(design.id);
      case "copy":
      case "cut":
      case "copy-reference": {
        const text = actions.remember(action === "cut");
        return text === null ? undefined : void writeTextToClipboard(text);
      }
      case "duplicate":
        return actions.duplicate();
      case "front":
      case "back":
        return actions.order(action);
      case "group":
        return setRenamingGroup(actions.group());
      case "ungroup":
        return actions.ungroup();
      case "lock":
        return actions.lock(!locked);
      case "copy-html":
        return actions.copyHtml(design);
      case "copy-png":
        return actions.copyPicture(design);
      case "download-png":
        return actions.downloadPictures(targets);
      case "download-file":
        return actions.downloadFile(design);
      case "download-html":
        return actions.downloadHtml(design);
      case "delete":
        return actions.remove(targets);
    }
  };

  const moveBy = (by: Point) => actions.nudge(by);
  /** Arrow keys move the selection as one step, saved when the key goes up. */
  const commitNudge = () => {
    const by = nudge.current;
    if (by === null) return;
    nudge.current = null;
    setMoving(null);
    moveBy(by);
  };
  const travel = useStableCallback((by: "undo" | "redo") => {
    const step = source[by]?.();
    if (step?.pageId != null && step.pageId !== page.id) pageActions.open(step.pageId);
  });
  /** Styles and moves on their way are part of what there is to undo. */
  const undoOrRedo = (by: "undo" | "redo") => {
    commitNudge();
    void tools.flush().then(() => travel(by));
  };

  const pan = (from: ReactPointerEvent, tap: string | null) => {
    const { x, y } = viewport.getState();
    gesture.current = { kind: "pan", from: onScreen(from), origin: { x, y }, tap };
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const at = onScreen(event);
    if (event.button > 1) return;
    commitNudge();
    pointers.current.set(event.pointerId, at);
    event.currentTarget.setPointerCapture(event.pointerId);
    const id = designUnder(event.target);
    const group = groupUnder(event.target);
    const [first, second] = [...pointers.current.values()];
    if (first !== undefined && second !== undefined) {
      const { x, y, zoom } = viewport.getState();
      gesture.current = {
        kind: "pinch",
        distance: Math.max(1, gap(first, second)),
        middle: between(first, second),
        start: { x, y, zoom },
      };
      setMoving(null);
      setGuides(NO_GUIDES);
      setMarquee(null);
      return;
    }
    const resizeHandle =
      isElementOfAnyWindow(event.target) && event.target.closest("[data-design-resize]") !== null;
    const box = placed.find((design) => design.id === id);
    if (resizeHandle && box !== undefined) {
      gesture.current = { kind: "resize", from: onCanvas(at), box };
      return;
    }
    if (event.button === 1 || panning || tool === "interact") {
      event.preventDefault();
      focusSurface();
      return pan(event, null);
    }
    if (tool === "comment") {
      if (id !== null) pick(id, at);
      else select([]);
      return;
    }
    if (event.pointerType === "touch") return pan(event, id ?? "");
    const ids =
      group === null
        ? id === null
          ? []
          : [id]
        : designs.filter((design) => design.group === group).map((design) => design.id);
    gesture.current = { kind: "press", from: at, ids, add: event.shiftKey || event.metaKey };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const at = onScreen(event);
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, at);
    const current = gesture.current;
    const free = event.metaKey || event.ctrlKey;
    if (current === null) {
      const id = designUnder(event.target);
      if (event.buttons !== 0) return;
      setMeasuring(event.altKey && selected.length > 0 ? id : null);
      const point = id === null ? null : inDesign(id, at);
      const picks =
        tool === "comment" || (tool === "select" && pickedHere !== null && id === pickedHere.id);
      if (picks && id !== null && point !== null) {
        tools.hoverAt(id, point, () => gesture.current === null);
      } else tools.clearHover();
      return;
    }
    switch (current.kind) {
      case "pan": {
        if (current.tap !== null && gap(at, current.from) < DRAG_THRESHOLD_PX) return;
        gesture.current = { ...current, tap: null };
        const { zoom } = viewport.getState();
        return setViewport({
          x: current.origin.x + at.x - current.from.x,
          y: current.origin.y + at.y - current.from.y,
          zoom,
        });
      }
      case "pinch": {
        const [first, second] = [...pointers.current.values()];
        if (first === undefined || second === undefined) return;
        const zoom = (current.start.zoom * gap(first, second)) / current.distance;
        const at = between(first, second);
        const zoomed = zoomDesignViewport(current.start, zoom, current.middle);
        return setViewport({
          ...zoomed,
          x: zoomed.x + at.x - current.middle.x,
          y: zoomed.y + at.y - current.middle.y,
        });
      }
      case "resize": {
        const { box } = current;
        const least = isDrawnDesign(box.design) ? DESIGN_MIN_WIDTH : DESIGN_FILE_MIN_WIDTH;
        const wanted = Math.min(
          DESIGN_MAX_WIDTH,
          Math.max(least, Math.round(box.width + onCanvas(at).x - current.from.x)),
        );
        const others = placed.filter(({ id }) => id !== box.id);
        const snapped = free
          ? { width: wanted, guides: NO_GUIDES }
          : snapDesignWidth({ ...box, width: wanted }, others, SNAP_PX / viewport.getState().zoom);
        setGuides(snapped.guides);
        return setResizing({
          id: box.id,
          width: Math.min(DESIGN_MAX_WIDTH, Math.max(least, snapped.width)),
        });
      }
      case "press": {
        if (gap(at, current.from) < DRAG_THRESHOLD_PX) return;
        const from = onCanvas(current.from);
        const pressed = placed.filter(({ id }) => current.ids.includes(id));
        // A locked design is ground to start a selection on, like the canvas itself.
        if (pressed.every(({ design }) => design.locked)) {
          gesture.current = { kind: "marquee", from, kept: current.add ? selection : [] };
          return;
        }
        if (!canEdit) return pan(event, null);
        const ids = current.ids.every((id) => selection.includes(id)) ? selection : current.ids;
        if (ids !== selection) select(ids);
        const moved = placed.filter(({ id, design }) => ids.includes(id) && !design.locked);
        const { x, y, zoom } = viewport.getState();
        const view = {
          x: -x / zoom,
          y: -y / zoom,
          width: size.width / zoom,
          height: size.height / zoom,
        };
        const seen = designIdsInside(placed, view);
        gesture.current = {
          kind: "move",
          from,
          ids: moved.map(({ id }) => id),
          box: designBounds(moved),
          around: placed.filter(({ id }) => seen.includes(id) && !moved.some((m) => m.id === id)),
        };
        return;
      }
      case "move": {
        const to = onCanvas(at);
        const way = { x: to.x - current.from.x, y: to.y - current.from.y };
        const straight = event.shiftKey ? (Math.abs(way.x) > Math.abs(way.y) ? "x" : "y") : null;
        const by = {
          x: straight === "y" ? 0 : Math.round(way.x),
          y: straight === "x" ? 0 : Math.round(way.y),
        };
        const { box } = current;
        const snapped = free
          ? { x: 0, y: 0, guides: NO_GUIDES }
          : snapDesigns(
              { ...box, x: box.x + by.x, y: box.y + by.y },
              current.around,
              SNAP_PX / viewport.getState().zoom,
            );
        setGuides(
          snapped.guides.filter(({ axis, distance }) =>
            straight === null ? true : distance ? axis === straight : axis !== straight,
          ),
        );
        return setMoving({
          ids: current.ids,
          by: {
            x: by.x + (straight === "y" ? 0 : snapped.x),
            y: by.y + (straight === "x" ? 0 : snapped.y),
          },
          copy: event.altKey,
        });
      }
      case "marquee": {
        const area = boxBetween(current.from, onCanvas(at));
        setMarquee(area);
        return select([...new Set([...current.kept, ...designIdsInside(placed, area)])]);
      }
    }
  };
  const endPointer = (event: ReactPointerEvent<HTMLDivElement>, committed: boolean) => {
    pointers.current.delete(event.pointerId);
    const current = gesture.current;
    gesture.current = null;
    setMoving(null);
    setResizing(null);
    setMarquee(null);
    setGuides(NO_GUIDES);
    if (current === null || !committed) return;
    if (current.kind === "pan" && current.tap !== null) {
      select(current.tap === "" ? [] : [current.tap]);
    }
    if (current.kind === "press") {
      const { ids } = current;
      const [id] = ids;
      if (id === undefined) return select([]);
      if (current.add) {
        return select(
          ids.every((one) => selection.includes(one))
            ? selection.filter((one) => !ids.includes(one))
            : [...new Set([...selection, ...ids])],
        );
      }
      if (pickedHere?.id === id && ids.length === 1) return pick(id, current.from);
      return select(ids);
    }
    if (current.kind === "move" && moving !== null && (moving.by.x !== 0 || moving.by.y !== 0)) {
      viewport.setState({ fitted: false });
      if (moving.copy) {
        const { box } = current;
        void actions.copyOnto(
          designs.filter(({ id }) => moving.ids.includes(id)),
          { at: { x: box.x + moving.by.x, y: box.y + moving.by.y } },
        );
      } else moveBy(moving.by);
    }
    if (current.kind === "resize" && resizing !== null) {
      const { design } = current.box;
      if (design.width !== resizing.width) {
        actions.change([{ id: design.id, width: resizing.width }]);
      }
      viewport.setState({ fitted: false });
    }
  };

  const onWheel = useStableCallback((event: WheelEvent) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1;
    const deltaX = event.deltaX * unit;
    const deltaY = event.deltaY * unit;
    if (event.ctrlKey || event.metaKey) {
      zoomBy(Math.exp(-Math.max(-50, Math.min(50, deltaY)) * 0.01), onScreen(event));
      return;
    }
    const { x, y, zoom } = viewport.getState();
    const sideways = event.shiftKey && deltaX === 0;
    setViewport({ x: x - (sideways ? deltaY : deltaX), y: y - (sideways ? 0 : deltaY), zoom });
  });

  const step = (by: 1 | -1) => {
    const order = tidyDesigns(placed).map(({ design }) => design.id);
    const at = selection.length === 1 ? order.indexOf(selection[0]!) : by === 1 ? -1 : 0;
    const next = order[(at + by + order.length) % order.length];
    if (next === undefined) return;
    select([next]);
    fit([next]);
  };
  const handleShortcut = (key: string, shift: boolean): boolean => {
    switch (key) {
      case "a":
        select(designs.map(({ id }) => id));
        return true;
      case "f":
        // A narrow window hides the list, and then the key stays the browser's own.
        if (!searchRef.current?.getClientRects().length) return false;
        searchRef.current.focus();
        return true;
    }
    if (!canEdit) return false;
    switch (key) {
      case "z":
        undoOrRedo(shift ? "redo" : "undo");
        return true;
      case "y":
        undoOrRedo("redo");
        return true;
      case "d":
        if (selected.length === 0) return false;
        if (pickedHere !== null) tools.change({ type: "duplicate" });
        else actions.duplicate();
        return true;
      case "g":
        if (selected.length === 0) return false;
        if (shift) actions.ungroup();
        else setRenamingGroup(actions.group());
        return true;
      case "l":
        if (!shift || selected.length === 0) return false;
        actions.lock(!selected.every(({ locked }) => locked));
        return true;
      default:
        return false;
    }
  };
  const handleArrow = (way: Point, far: boolean) => {
    if (pickedHere !== null && canEdit) {
      return tools.change({ type: way.x + way.y < 0 ? "move-up" : "move-down" });
    }
    if (actions.movable.length > 0 && canEdit) {
      const distance = far ? 10 : 1;
      const by = {
        x: (nudge.current?.x ?? 0) + way.x * distance,
        y: (nudge.current?.y ?? 0) + way.y * distance,
      };
      nudge.current = by;
      setMoving({ ids: actions.movable.map(({ id }) => id), by, copy: false });
      viewport.setState({ fitted: false });
      return;
    }
    const { x, y, zoom } = viewport.getState();
    const distance = far ? 400 : 40;
    setViewport({ x: x - way.x * distance, y: y - way.y * distance, zoom });
  };
  const handleEnter = (shift: boolean): boolean => {
    const [only] = selected.length === 1 ? selected : [];
    if (only === undefined || !canEdit) return false;
    if (pickedHere !== null) {
      const { children, path, textNode } = pickedHere.element;
      if (shift) {
        if (path.length > 0) void tools.pickPath(pickedHere.id, path.slice(0, -1));
      } else if (textNode !== null) void tools.typeIn(pickedHere);
      else if (children > 0) void tools.pickPath(pickedHere.id, [...path, 0]);
    } else if (only.note !== null) setWriting(only.id);
    else setRenaming(only.id);
    return true;
  };
  /** Returns whether the canvas used the key. */
  const handleKey = (event: ReactKeyboardEvent<HTMLDivElement>): boolean => {
    if (event.nativeEvent.isComposing || event.altKey) return false;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.metaKey || event.ctrlKey) return handleShortcut(key, event.shiftKey);
    if (key === " ") {
      setSpaceHeld(true);
      return true;
    }
    const arrow = ARROWS[key];
    if (arrow !== undefined) {
      handleArrow(arrow, event.shiftKey);
      return true;
    }
    if (key === "p" && event.shiftKey) {
      const first = selected.find(isDrawnDesign) ?? designs.find(isDrawnDesign);
      setPreviewing(first?.id ?? null);
      return true;
    }
    const nextTool = TOOL_KEYS[key];
    if (nextTool !== undefined) {
      if (nextTool === "comment" && !canEdit) return false;
      changeTool(nextTool);
      return true;
    }
    switch (key) {
      case "n":
        if (!canEdit) return false;
        props.onNew();
        return true;
      case "i":
        if (!canEdit) return false;
        filesRef.current?.click();
        return true;
      case "s":
        if (!canEdit) return false;
        addNote(middleOfView());
        return true;
      case "?":
        setHelping(true);
        return true;
      case "F2":
      case "Enter":
        return handleEnter(event.shiftKey);
      case "Tab": {
        // Only while something is selected, so the keyboard can still leave the canvas.
        if (selected.length === 0) return false;
        if (pickedHere === null) step(event.shiftKey ? -1 : 1);
        else {
          const { path, siblings } = pickedHere.element;
          const next = ((path.at(-1) ?? 0) + (event.shiftKey ? siblings - 1 : 1)) % siblings;
          if (path.length > 0) void tools.pickPath(pickedHere.id, [...path.slice(0, -1), next]);
        }
        return true;
      }
      case "PageUp":
      case "PageDown":
        pageActions.step(key === "PageDown" ? 1 : -1);
        return true;
      case "+":
      case "=":
        zoomBy(1.25);
        return true;
      case "-":
        zoomBy(1 / 1.25);
        return true;
      case "0":
        actualSize();
        return true;
      case "1":
        fit();
        return true;
      case "2":
        if (selection.length === 0) return false;
        fit(selection);
        return true;
      case "]":
      case "[":
        if (!canEdit || selected.length === 0) return false;
        actions.order(key === "]" ? "front" : "back");
        return true;
      case "Delete":
      case "Backspace":
        if (selected.length === 0) return false;
        if (pickedHere === null) actions.remove(selected);
        else if (canEdit) tools.change({ type: "delete" });
        return true;
      case "Escape":
        if (cutIds !== null) designClipboardStore.setState({ copied: null });
        else if (pickedHere !== null) tools.choose(null);
        else if (selection.length > 0) select([]);
        else if (tool !== "select") changeTool("select");
        else return false;
        return true;
      default:
        return false;
    }
  };

  const pasteText = (text: string) => {
    const trimmed = text.trim();
    if (!canEdit || trimmed === "" || actions.pasteReferences(trimmed)) return;
    const file = markupFile(trimmed);
    if (file !== null) addFiles([file], null, { gently: true });
    else if (trimmed.length <= DESIGN_NOTE_MAX_LENGTH) void actions.pasteNote(trimmed);
  };
  const onCopy = (event: ReactClipboardEvent, cut: boolean) => {
    if (!isOnCanvas(event) || isTyping(event.target)) return;
    if (selected.length === 0 || (cut && !canEdit)) return;
    if (event.currentTarget.ownerDocument.getSelection()?.toString()) return;
    event.preventDefault();
    if (pickedHere !== null) {
      if (!cut) void tools.markup(pickedHere).then((html) => writeTextToClipboard(html));
      return;
    }
    const text = actions.remember(cut);
    if (text !== null) event.clipboardData.setData("text/plain", text);
  };

  const onPaste = useStableCallback((event: ClipboardEvent) => {
    const { clipboardData, target } = event;
    if (!canEdit || clipboardData === null || target === null) return;
    const pasted = [...clipboardData.files];
    if (pasted.length === 0 && isTyping(target)) return;
    event.preventDefault();
    if (pasted.length > 0) addFiles(pasted, null, { gently: true });
    else pasteText(clipboardData.getData("text/plain"));
  });
  /** In T3 Design the focus can also be in its header, such as after opening another project. */
  const onPasteAround = useStableCallback((event: ClipboardEvent) => {
    const { target } = event;
    if (workspace === undefined || event.defaultPrevented || !isElementOfAnyWindow(target)) return;
    const around = surfaceRef.current?.parentElement;
    const isElsewhere =
      around?.contains(target) === true ||
      isTyping(target) ||
      target.closest("[role='dialog'], [role='menu']") !== null;
    if (!isElsewhere) onPaste(event);
  });
  const attachSurface = useStableCallback((surface: HTMLDivElement) => {
    surfaceRef.current = surface;
    const { activeElement, body } = surface.ownerDocument;
    // Keys work on the canvas right after it opens, unless the user is already typing elsewhere.
    if (workspace !== undefined && (activeElement === null || activeElement === body)) {
      surface.focus({ preventScroll: true });
    }
    surface.addEventListener("wheel", onWheel, { passive: false });
    surface.ownerDocument.addEventListener("paste", onPasteAround);
    const stopObserving = observeResize(surface, ([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize((known) =>
        known.width === width && known.height === height ? known : { width, height },
      );
    });
    return () => {
      surfaceRef.current = null;
      surface.removeEventListener("wheel", onWheel);
      surface.ownerDocument.removeEventListener("paste", onPasteAround);
      stopObserving();
    };
  });
  // Written straight to the nodes: a pan would otherwise render the canvas every frame.
  const attachWorld = (world: HTMLDivElement) => {
    const surface = world.parentElement;
    surface?.style.setProperty(
      "background-image",
      "radial-gradient(circle, var(--border) 1px, transparent 1px)",
    );
    const apply = ({ x, y, zoom }: DesignViewport) => {
      world.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${zoom})`;
      world.style.setProperty("--design-scale", String(1 / zoom));
      world.toggleAttribute("data-far", zoom < LABEL_ZOOM);
      const spacing = DOT_SPACING * zoom * 2 ** Math.ceil(Math.log2(16 / (DOT_SPACING * zoom)));
      surface?.style.setProperty("background-size", `${spacing}px ${spacing}px`);
      surface?.style.setProperty("background-position", `${x}px ${y}px`);
    };
    apply(viewport.getState());
    return viewport.subscribe(apply);
  };

  const onHeight = useStableCallback((attachmentId: string, height: number) => {
    setHeights((known) =>
      known[attachmentId] === height ? known : { ...known, [attachmentId]: height },
    );
  });
  const onEscape = useStableCallback(() => {
    changeTool("select");
    focusSurface();
  });
  const onRename = useStableCallback((design: Design, title: string | null) => {
    if (renaming !== design.id) return;
    setRenaming(null);
    const next = title?.trim() ?? "";
    if (next !== "" && next !== design.title) actions.change([{ id: design.id, title: next }]);
    focusSurface();
  });
  const renameGroup = (group: string, name: string | null) => {
    if (renamingGroup !== group) return;
    setRenamingGroup(null);
    const next = name?.trim() ?? "";
    if (next !== "" && next !== group) {
      actions.change(
        designs.filter((design) => design.group === group).map(({ id }) => ({ id, group: next })),
      );
    }
    focusSurface();
  };
  const onNoteText = useStableCallback((design: Design, text: string) => {
    if (writing !== design.id || design.note === null) return;
    setWriting(null);
    const note = { ...design.note, text: text.trim() };
    if (note.text === "") actions.change([{ id: design.id, deleted: true }]);
    else if (note.text !== design.note.text) actions.change([{ id: design.id, note }]);
  });
  const onOpenDesign = useStableCallback((id: string) => {
    if (source.designs.some((design) => design.id === id)) pageActions.reveal([id]);
  });

  const measured = placed.find(({ id }) => id === measuring);
  const elementBox = (id: string, { rect }: DesignElement) => {
    const frame = placed.find((design) => design.id === id);
    return frame === undefined ? null : { ...rect, x: rect.x + frame.x, y: rect.y + frame.y };
  };
  const pickedBox = pickedHere === null ? null : elementBox(pickedHere.id, pickedHere.element);
  const hoveredBox =
    tools.hovered === null ? null : elementBox(tools.hovered.id, tools.hovered.element);
  const distances =
    measured === undefined || chosen.length === 0
      ? NO_GUIDES
      : pickedBox !== null && hoveredBox !== null
        ? measureDesigns(pickedBox, hoveredBox)
        : pickedHere === null && !selection.includes(measured.id)
          ? measureDesigns(designBounds(chosen), measured)
          : NO_GUIDES;

  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden bg-muted/40"
      onDragOver={(event) => {
        if (!canEdit || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(event) => {
        const { relatedTarget } = event;
        if (isElementOfAnyWindow(relatedTarget) && event.currentTarget.contains(relatedTarget)) {
          return;
        }
        setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        if (!canEdit || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        addFiles([...event.dataTransfer.files], onCanvas(onScreen(event)));
        focusSurface();
      }}
      onKeyDown={(event) => {
        // The lists and panels around the canvas take its shortcuts too, such as paste after
        // opening a page. What opens above them, such as a menu, does not.
        if (!(event.metaKey || event.ctrlKey) || event.defaultPrevented) return;
        if (!isOnCanvas(event) || isTyping(event.target) || !handleKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onPaste={(event) => {
        if (isOnCanvas(event)) onPaste(event.nativeEvent);
      }}
      onCopy={(event) => onCopy(event, false)}
      onCut={(event) => onCopy(event, true)}
    >
      <input
        ref={filesRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          addFiles([...(event.currentTarget.files ?? [])], null);
          event.currentTarget.value = "";
        }}
      />
      <div
        ref={attachSurface}
        role="application"
        aria-label={gt`Design canvas`}
        tabIndex={0}
        className={cn(
          "absolute inset-0 touch-none select-none overflow-hidden outline-none",
          panning
            ? "cursor-grab active:cursor-grabbing"
            : tool === "comment"
              ? "cursor-crosshair"
              : "cursor-default",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endPointer(event, true)}
        onPointerCancel={(event) => endPointer(event, false)}
        onPointerLeave={() => {
          tools.clearHover();
          setMeasuring(null);
        }}
        onDoubleClick={(event) => {
          // The canvas captured the pointer, so the event names it instead of what was clicked.
          const target = event.currentTarget.ownerDocument.elementFromPoint(
            event.clientX,
            event.clientY,
          );
          if (target === null || tool !== "select") return;
          const group = groupUnder(target);
          if (group !== null && canEdit) return setRenamingGroup(group);
          const design = designs.find(({ id }) => id === designUnder(target));
          if (design === undefined) return;
          if (canEdit && target.closest("[data-design-label]") !== null) setRenaming(design.id);
          else if (design.file !== null) fit([design.id]);
          else if (design.note === null) {
            pick(design.id, onScreen(event), { type: pickedHere?.id === design.id });
          } else if (canEdit) {
            select([design.id]);
            setWriting(design.id);
          }
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          const id = designUnder(event.target);
          const group = groupUnder(event.target);
          const ids =
            group !== null
              ? designs.filter((design) => design.group === group).map((design) => design.id)
              : id === null
                ? []
                : selection.includes(id)
                  ? selection
                  : [id];
          if (ids !== selection) select(ids);
          void openMenu(
            designs.filter((design) => ids.includes(design.id)),
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
            onCanvas(onScreen(event)),
          );
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          openContextMenuFromKeyboard(event);
          if (!handleKey(event)) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onKeyUp={(event) => {
          if (event.key === " ") setSpaceHeld(false);
          if (event.key in ARROWS) commitNudge();
        }}
        onBlur={() => {
          setSpaceHeld(false);
          commitNudge();
        }}
      >
        <div
          ref={attachWorld}
          className="group/canvas absolute top-0 left-0 size-0 origin-top-left"
        >
          <div className="isolate">
            {placed.map(({ design, x, y, width, height }) => (
              <DesignFrame
                key={design.id}
                environmentId={environmentId}
                design={design}
                x={x}
                y={y}
                width={width}
                height={height}
                live={live.has(design.id)}
                reload={tools.reloads[design.id] ?? 0}
                selected={selection.includes(design.id)}
                cut={cutIds?.includes(design.id) === true}
                interactive={tool === "interact" && !spaceHeld}
                hovered={tools.hovered?.id === design.id ? tools.hovered.element : null}
                picked={pickedHere?.id === design.id ? pickedHere.element : null}
                resizable={
                  canEdit &&
                  tool === "select" &&
                  selected.length === 1 &&
                  selected[0] === design &&
                  !design.locked &&
                  (design.file === null || design.file.width !== null)
                }
                renaming={renaming === design.id}
                typing={writing === design.id || tools.typing === design.id}
                onNoteText={onNoteText}
                onShown={tools.onShown}
                onOpenDesign={onOpenDesign}
                onRename={onRename}
                onHeight={onHeight}
                onEscape={onEscape}
                agents={
                  workspace?.agents.filter(({ designIds }) => designIds.includes(design.id)) ??
                  NO_AGENTS
                }
              />
            ))}
          </div>
          {uploads.map((upload) => (
            <div
              key={upload.key}
              role="status"
              aria-label={gt`Adding ${{ name: upload.name }}`}
              className="pointer-events-none absolute flex items-center justify-center bg-muted outline outline-info outline-dashed"
              style={{
                left: upload.x,
                top: upload.y,
                width: upload.width,
                height: upload.height,
                outlineWidth: "calc(2px * var(--design-scale))",
              }}
            >
              {upload.preview === null ? null : (
                <img src={upload.preview} alt="" className="size-full object-contain opacity-50" />
              )}
              <span className="absolute" style={{ transform: "scale(var(--design-scale))" }}>
                <Spinner />
              </span>
            </div>
          ))}
          {designRows(placed).map((row) => (
            <div key={row.group} className="absolute size-0" style={{ left: row.x, top: row.y }}>
              <div
                className="absolute bottom-0 left-0 origin-bottom-left pb-7 group-data-far/canvas:pb-1"
                style={{ transform: "scale(var(--design-scale))" }}
              >
                {renamingGroup === row.group ? (
                  <span className="block w-48">
                    <Input
                      size="sm"
                      autoFocus
                      aria-label={gt`Group name`}
                      defaultValue={row.group}
                      maxLength={80}
                      onFocus={(event) => event.currentTarget.select()}
                      onPointerDown={(event) => event.stopPropagation()}
                      onBlur={(event) => renameGroup(row.group, event.currentTarget.value)}
                      onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Enter") event.currentTarget.blur();
                        if (event.key === "Escape") renameGroup(row.group, null);
                      }}
                    />
                  </span>
                ) : (
                  <span
                    data-design-group={row.group}
                    className={cn(
                      "whitespace-nowrap font-semibold text-sm",
                      row.ids.every((id) => selection.includes(id))
                        ? "text-info-foreground"
                        : "text-foreground",
                    )}
                    dir={textDirection(row.group)}
                  >
                    {row.group}
                  </span>
                )}
              </div>
            </div>
          ))}
          {moving?.copy === true
            ? placed
                .filter(({ id }) => moving.ids.includes(id))
                .map(({ id, x, y, width, height }) => (
                  <div
                    key={id}
                    className="pointer-events-none absolute bg-info/10 outline outline-info"
                    style={{
                      left: x + moving.by.x,
                      top: y + moving.by.y,
                      width,
                      height,
                      outlineWidth: "calc(2px * var(--design-scale))",
                    }}
                  />
                ))
            : null}
          <DesignGuides guides={moving === null && resizing === null ? distances : guides} />
          {marquee === null ? null : (
            <div
              className="pointer-events-none absolute bg-info/10 outline outline-info"
              style={{
                outlineWidth: "var(--design-scale)",
                left: marquee.x,
                top: marquee.y,
                width: marquee.width,
                height: marquee.height,
              }}
            />
          )}
        </div>
      </div>
      {dropping ? (
        <div className="pointer-events-none absolute inset-1 z-10 flex items-start justify-center rounded-lg bg-info/5 pt-14 outline-2 outline-info outline-dashed">
          <span className="surface-glass rounded-full border px-3 py-1.5 font-medium text-sm shadow-lg">
            <T>Drop to add to this page</T>
          </span>
        </div>
      ) : null}
      {designs.length === 0 && uploads.length === 0 && workspace !== undefined ? (
        <div className="absolute inset-x-0 top-0 bottom-56 flex flex-col overflow-y-auto">
          {workspace.empty}
        </div>
      ) : null}
      <div className="@container pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-3 *:pointer-events-auto">
        {canEdit &&
        (workspace !== undefined ||
          (selected.length > 0 && moving === null && resizing === null)) ? (
          <DesignRequestBar
            // What is typed on T3 Design stays while the user picks what it is about.
            key={
              workspace !== undefined
                ? "canvas"
                : selected.length === 1
                  ? selected[0]!.id
                  : "several"
            }
            inputRef={askRef}
            askControls={workspace?.askControls(selected)}
            designs={selected}
            element={pickedHere?.element ?? null}
            pageName={page.name}
            onSend={(comment) => props.onComment(selected, pickedHere?.element ?? null, comment)}
            onVariations={(count, delegate, direction) =>
              props.onVariations(selected[0]!, { count, delegate, direction })
            }
            onBuild={(note) => props.onBuild(selected, note)}
            onWidth={(width) => actions.change([{ id: selected[0]!.id, width }])}
            onStar={(starred) => actions.change(selected.map(({ id }) => ({ id, starred })))}
            onMore={(event: ReactMouseEvent) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              void openMenu(
                selected,
                { x: bounds.left, y: bounds.bottom },
                contextMenuSourceOf(event),
                null,
              );
            }}
            onClose={() => {
              if (pickedHere !== null) tools.choose(null);
              else select([]);
              focusSurface();
            }}
          />
        ) : null}
        <DesignToolbar
          viewport={viewport}
          tool={tool}
          canEdit={canEdit}
          onTool={changeTool}
          onZoom={zoomBy}
          onActualSize={actualSize}
          onFit={() => fit()}
          onTidy={tidy}
          onNew={props.onNew}
          onNote={() => addNote(middleOfView())}
          onUndo={source.undo === null ? null : () => undoOrRedo("undo")}
          onRedo={source.redo === null ? null : () => undoOrRedo("redo")}
          onHelp={() => setHelping(true)}
          onAddFiles={() => filesRef.current?.click()}
          onOpenWorkspace={props.onOpenWorkspace}
        />
      </div>
      {workspace === undefined ? null : (
        <div className="pointer-events-none absolute top-3 bottom-56 left-3 flex flex-col gap-2 *:pointer-events-auto max-md:hidden">
          {workspace.pagesList}
          {source.designs.length === 0 ? null : (
            <DesignLayers
              page={page}
              pages={pages}
              designs={source.designs}
              selection={selection}
              searchRef={searchRef}
              onSelect={(design, { add }) =>
                add && design.pageId === page.id
                  ? select([...new Set([...selection, design.id])])
                  : pageActions.reveal([design.id], { gently: true })
              }
              onOpen={(design) => pageActions.reveal([design.id])}
            />
          )}
          {workspace.agentsList}
        </div>
      )}
      {showsProperties && tool !== "interact" ? (
        <aside
          aria-label={gt`Properties`}
          className="surface-glass absolute top-3 right-3 flex max-h-[calc(100%-15rem)] w-64 flex-col overflow-y-auto rounded-xl border shadow-lg"
        >
          {pickedHere === null ? (
            <DesignProperties
              key={selection.join(" ")}
              chosen={chosen}
              actions={actions}
              canEdit={canEdit}
              onPreview={() => setPreviewing(selected.find(isDrawnDesign)?.id ?? null)}
            />
          ) : (
            <DesignElementPanel
              key={`${pickedHere.id} ${pickedHere.element.path.join(".")}`}
              target={pickedHere}
              tools={tools}
              canEdit={canEdit}
              designs={source.designs}
              system={source.system}
            />
          )}
        </aside>
      ) : null}
      {previewing === null ? null : (
        <DesignPreview
          environmentId={environmentId}
          designs={tidyDesigns(placed).map(({ design }) => design.design)}
          everyDesign={source.designs}
          startId={previewing}
          onClose={() => {
            setPreviewing(null);
            focusSurface();
          }}
        />
      )}
      <DesignShortcuts
        open={helping}
        canEdit={canEdit}
        onClose={() => {
          setHelping(false);
          focusSurface();
        }}
      />
    </div>
  );
}
