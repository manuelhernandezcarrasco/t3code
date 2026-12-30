import {
  type CanvasPage,
  type Design,
  DESIGN_FILE_MIN_WIDTH,
  DESIGN_MAX_WIDTH,
  DESIGN_MIN_WIDTH,
  type DesignChange,
  type DesignFile,
  type DesignRevision,
} from "@t3tools/contracts/design";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ContextMenuItem, ContextMenuSource } from "@t3tools/contracts/ipc";
import {
  designIdsInside,
  designRows,
  type DesignViewport,
  fitDesignViewport,
  liveDesignIds,
  shownDesignRevision,
  zoomDesignViewport,
} from "@t3tools/client-runtime/design-canvas";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type DesignElement,
  designHeight,
  designPageUrl,
  placeDesign,
  tidyDesigns,
} from "@t3tools/shared/design";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { formatModelSlugName } from "@t3tools/shared/model";
import { plural, T, useGT, useMessages } from "gt-react";
import {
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
import { downloadTextFile } from "~/proposedPlan";
import { textDirection } from "~/textDirection";
import { formatShortTimestamp } from "~/timestampFormat";

import { downloadMedia } from "../media/mediaContent";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { designElementAt } from "./designHitTest";
import { DesignFrame } from "./DesignFrame";
import { readDesignPage } from "./designPageSource";
import { DesignRequestBar } from "./DesignRequestBar";
import { DesignToolbar, type DesignTool } from "./DesignToolbar";
import type { DesignViewportState, DesignViewportStore } from "./designViewportStore";
import type { CanvasPages } from "./useCanvasPages";
import type { DesignAgentView } from "./useDesignAgents";
import type { DesignFilesPlace, useDesignFiles } from "./useDesignFiles";

interface Point {
  readonly x: number;
  readonly y: number;
}

type Box = Point & { readonly width: number; readonly height: number };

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
      readonly id: string | null;
      readonly add: boolean;
    }
  | { readonly kind: "move"; readonly from: Point; readonly ids: ReadonlyArray<string> }
  | { readonly kind: "marquee"; readonly from: Point; readonly kept: ReadonlyArray<string> }
  | { readonly kind: "resize"; readonly from: Point; readonly id: string; readonly width: number }
  | { readonly kind: "pinch"; readonly distance: number; readonly start: DesignViewport };

interface PickedElement {
  readonly id: string;
  /** The page it was found in; a new version may not have it. */
  readonly attachmentId: string;
  readonly element: DesignElement;
}

const DRAG_THRESHOLD_PX = 4;
/** Below this, a label would cover the page on the line above. */
const LABEL_ZOOM = 0.15;
const DOT_SPACING = 24;
const FIT_INSET = { x: 32, top: 56, bottom: 72 };
const SELECTION_INSET = { x: 32, top: 56, bottom: 232 };
/** Keeps designs clear of the pages and agents, where there is room beside them. */
const LISTS_WIDTH = 240;
const LISTS_INSET_MIN_WIDTH = 640;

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

const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

const boxBetween = (a: Point, b: Point): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

type MenuAction =
  | "zoom"
  | "rename"
  | "duplicate"
  | `page:${string}`
  | "move"
  | "new-page"
  | "download-file"
  | "copy-reference"
  | "copy-html"
  | "download"
  | "history"
  | `revision:${number}`
  | "delete";

export function DesignCanvasView(props: {
  readonly environmentId: EnvironmentId;
  readonly viewport: DesignViewportStore;
  readonly page: CanvasPage;
  readonly pages: ReadonlyArray<CanvasPage>;
  readonly pageActions: CanvasPages;
  /** The designs on `page`. */
  readonly designs: ReadonlyArray<Design>;
  readonly files: ReturnType<typeof useDesignFiles>;
  readonly canEdit: boolean;
  readonly pageUrl: (attachmentId: string, title: string) => Promise<string | null>;
  readonly fileDownloadUrl: (attachmentId: string, file: DesignFile) => Promise<string | null>;
  readonly onChange: (changes: ReadonlyArray<DesignChange>) => void;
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
    readonly onDuplicate: (design: Design) => void;
    /** Shows until there is a design. */
    readonly empty: ReactNode;
  };
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { canEdit, designs, files, page, pageActions, viewport, onChange, workspace } = props;
  const uploads = files.uploads.filter(({ pageId }) => pageId === page.id);
  const filesRef = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tool, setTool] = useState<DesignTool>("select");
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [picks, setSelection] = useState<ReadonlyArray<string>>([]);
  const selection = picks.filter((id) => designs.some((design) => design.id === id));
  const [picked, setPicked] = useState<PickedElement | null>(null);
  const [hovered, setHovered] = useState<PickedElement | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [heights, setHeights] = useState<Readonly<Record<string, number>>>({});
  const [moving, setMoving] = useState<{ ids: ReadonlyArray<string>; by: Point } | null>(null);
  const [resizing, setResizing] = useState<{ id: string; width: number } | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const hover = useRef<{ busy: boolean; next: (() => void) | null }>({ busy: false, next: null });

  const placed = designs.map((design) => {
    const revision = shownDesignRevision(design);
    const by = moving?.ids.includes(design.id) ? moving.by : { x: 0, y: 0 };
    const width = resizing?.id === design.id ? resizing.width : design.width;
    return {
      id: design.id as string,
      group: design.group,
      design,
      attachmentId: revision?.attachmentId ?? "",
      x: design.x + by.x,
      y: design.y + by.y,
      isFile: design.file !== null,
      width,
      height: designHeight({
        file: design.file,
        width,
        height: heights[revision?.attachmentId ?? ""] ?? revision?.height ?? 0,
      }),
    };
  });
  const liveKey = useStore(viewport, (at) => liveDesignIds(placed, at, size).toSorted().join("\n"));
  const live = new Set(liveKey.split("\n"));
  const selected = designs.filter((design) => selection.includes(design.id));
  const pickedHere =
    picked !== null &&
    selection.includes(picked.id) &&
    placed.some(({ attachmentId }) => attachmentId === picked.attachmentId)
      ? picked
      : null;
  const panning = tool === "hand" || spaceHeld;

  const setViewport = (next: DesignViewport, fitted: DesignViewportState["fitted"] = false) =>
    viewport.setState({ x: next.x, y: next.y, zoom: next.zoom, fitted });
  const fit = (ids?: ReadonlyArray<string>) => {
    const inset = ids === undefined && workspace === undefined ? FIT_INSET : SELECTION_INSET;
    const besideLists =
      workspace !== undefined && size.width >= LISTS_INSET_MIN_WIDTH ? LISTS_WIDTH : 0;
    const next = fitDesignViewport(
      ids === undefined ? placed : placed.filter(({ id }) => ids.includes(id)),
      { width: size.width - besideLists, height: size.height },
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
  const tidy = () => {
    const changes = tidyDesigns(placed).flatMap(({ design, x, y }) =>
      design.design.x === x && design.design.y === y ? [] : [{ id: design.design.id, x, y }],
    );
    if (changes.length > 0) onChange(changes);
    viewport.setState({ fitted: true });
  };
  /** Also drops the answer still on its way from a page. */
  const clearHover = () => {
    hover.current = { busy: false, next: null };
    setHovered(null);
  };
  const select = (ids: ReadonlyArray<string>) => {
    setSelection(ids);
    setPicked(null);
    clearHover();
  };
  const changeTool = (next: DesignTool) => {
    setTool(next);
    clearHover();
    if (next === "interact") select([]);
  };
  const focusSurface = () => surfaceRef.current?.focus({ preventScroll: true });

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
        if (revealed.length > 0) fit(revealed);
        pageActions.revealed();
        if (workspace !== undefined) askRef.current?.focus({ preventScroll: true });
        return;
      }
      const { fitted } = viewport.getState();
      if (fitted !== false && gesture.current === null) fit(fitted === true ? undefined : fitted);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the external viewport store when the panel or the designs change size
  useLayoutEffect(() => fitIfFollowing(boundsKey, reveal), [boundsKey, reveal, fitIfFollowing]);

  const addFiles = (chosen: ReadonlyArray<File>, at: Point | null) => {
    if (!canEdit || chosen.length === 0) return;
    const place: DesignFilesPlace = (block) =>
      at === null
        ? placeDesign(placed, null, block)
        : { x: at.x - block.width / 2, y: at.y - block.height / 2 };
    void files.add(page.id, chosen, place).then((ids) => {
      if (ids.length === 0) return;
      // Selected, so the next request can already work from them.
      if (at === null) pageActions.reveal(ids);
      else select(ids);
    });
  };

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
  const elementAt = async (id: string, at: Point): Promise<PickedElement | null> => {
    const frame = surfaceRef.current?.querySelector<HTMLIFrameElement>(
      `[data-design-id="${CSS.escape(id)}"] iframe[data-design-page]`,
    );
    const box = placed.find((design) => design.id === id);
    if (!frame || !box) return null;
    const point = onCanvas(at);
    const element = await designElementAt(frame, { x: point.x - box.x, y: point.y - box.y });
    return element === null ? null : { id, attachmentId: box.attachmentId, element };
  };
  const pick = (id: string, at: Point) => {
    void elementAt(id, at).then((hit) => {
      setSelection([id]);
      setPicked(hit);
      clearHover();
    });
  };
  const hoverElement = (id: string | null, at: Point) => {
    if (id === null) return clearHover();
    const ask = () => {
      const asked = { busy: true, next: null };
      hover.current = asked;
      void elementAt(id, at).then((hit) => {
        if (hover.current !== asked) return;
        const { next } = hover.current;
        hover.current = { busy: false, next: null };
        if (next !== null) next();
        else if (gesture.current === null) setHovered(hit);
      });
    };
    if (hover.current.busy) hover.current.next = ask;
    else ask();
  };

  const remove = (removed: ReadonlyArray<Design>) => {
    if (!canEdit || removed.length === 0) return;
    onChange(removed.map(({ id }) => ({ id, deleted: true })));
    select([]);
    const count = removed.length;
    const toastId = toastManager.add({
      type: "info",
      title:
        count === 1
          ? gt`Deleted ${{ title: removed[0]?.title ?? "" }}`
          : gt`${plural({ count }, { one: "Design deleted", other: "Designs deleted" })}`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          onChange(removed.map(({ id }) => ({ id, deleted: false })));
          toastManager.close(toastId);
        },
      },
    });
  };
  const withPage = (design: Design, use: (html: string) => void | Promise<unknown>) =>
    withUrl(
      design,
      ({ attachmentId }) => props.pageUrl(attachmentId, design.title),
      async (url) => use(await readDesignPage(url)),
    );
  const withUrl = (
    design: Design,
    urlOf: (revision: DesignRevision) => Promise<string | null>,
    use: (url: string) => Promise<unknown>,
  ) => {
    const revision = shownDesignRevision(design);
    if (revision === undefined) return;
    void urlOf(revision)
      .then(async (url) => {
        if (url === null) throw new Error(gt`Reconnect to the environment and try again.`);
        await use(url);
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: gt`Page unavailable`,
          description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
        });
      });
  };
  const openMenu = async (
    targets: ReadonlyArray<Design>,
    position: Point,
    source: ContextMenuSource,
  ) => {
    const [design] = targets;
    const api = readLocalApi();
    if (design === undefined || !api) return;
    const only = targets.length === 1;
    const count = targets.length;
    const items: ContextMenuItem<MenuAction>[] = [
      { id: "zoom", label: gt`Zoom to selection` },
      ...(only
        ? [
            ...(canEdit ? [{ id: "rename" as const, label: gt`Rename` }] : []),
            ...(canEdit && design.revisions.length > 1
              ? [
                  {
                    id: "history" as const,
                    label: gt`Versions`,
                    children: design.revisions.map((saved) => ({
                      id: `revision:${saved.revision}` as const,
                      label: [
                        gt`Version ${{ number: saved.revision }}`,
                        ...(saved.model ? [formatModelSlugName(saved.model)] : []),
                        formatShortTimestamp(saved.createdAt, timestampFormat),
                      ].join(" · "),
                      checked: saved.revision === design.revision,
                    })),
                  },
                ]
              : []),
            ...(canEdit && workspace !== undefined
              ? [{ id: "duplicate" as const, label: gt`Duplicate` }]
              : []),
          ]
        : []),
      ...(canEdit
        ? [
            {
              id: "move" as const,
              label: gt`Move to page`,
              children: [
                ...props.pages
                  .filter(({ id }) => id !== page.id)
                  .map(({ id, name }) => ({ id: `page:${id}` as const, label: name })),
                {
                  id: "new-page" as const,
                  label: gt`New page`,
                  separatorBefore: props.pages.length > 1,
                },
              ],
            },
          ]
        : []),
      ...(only && design.file === null
        ? [
            { id: "copy-html" as const, label: gt`Copy HTML`, separatorBefore: true },
            { id: "download" as const, label: gt`Download HTML` },
          ]
        : []),
      ...(only && design.file !== null
        ? [
            {
              id: "download-file" as const,
              label: gt({ context: "verb, saves a file" })`Download`,
              separatorBefore: true,
            },
          ]
        : []),
      { id: "copy-reference", label: gt`Copy reference for a chat` },
      ...(canEdit
        ? [
            {
              id: "delete" as const,
              label: targets.some(({ file }) => file !== null)
                ? gt`Delete`
                : gt`${plural({ count }, { one: "Delete design", other: "Delete designs" })}`,
              destructive: true,
              separatorBefore: true,
            },
          ]
        : []),
    ];
    const action = await api.contextMenu.show(items, position, source);
    if (action === null) return;
    if (action.startsWith("revision:")) {
      onChange([{ id: design.id, revision: Number(action.slice("revision:".length)) }]);
      return;
    }
    if (action.startsWith("page:") || action === "new-page") {
      const target =
        action === "new-page"
          ? await pageActions.add()
          : props.pages.find(({ id }) => id === action.slice("page:".length));
      if (target) onChange(targets.map(({ id }) => ({ id, pageId: target.id })));
      return;
    }
    switch (action) {
      case "zoom":
        return fit(targets.map(({ id }) => id));
      case "rename":
        return setRenaming(design.id);
      case "duplicate":
        return workspace?.onDuplicate(design);
      case "copy-reference":
        return void writeTextToClipboard(
          targets.map(({ id, title }) => `${title} (${designPageUrl(id)})`).join("\n"),
        );
      case "copy-html":
        return withPage(design, (html) => writeTextToClipboard(html));
      case "download-file":
        return withUrl(
          design,
          ({ attachmentId }) =>
            design.file === null
              ? Promise.resolve(null)
              : props.fileDownloadUrl(attachmentId, design.file),
          (url) => downloadMedia(url, design.file?.name ?? design.title),
        );
      case "download":
        return withPage(design, (html) =>
          downloadTextFile(htmlRenderFileName(design.title), html, "text/html"),
        );
      case "delete":
        return remove(targets);
    }
  };

  const pan = (from: ReactPointerEvent, tap: string | null) => {
    const { x, y } = viewport.getState();
    gesture.current = { kind: "pan", from: onScreen(from), origin: { x, y }, tap };
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const at = onScreen(event);
    if (event.button > 1) return;
    pointers.current.set(event.pointerId, at);
    event.currentTarget.setPointerCapture(event.pointerId);
    const id = designUnder(event.target);
    const [first, second] = [...pointers.current.values()];
    if (first !== undefined && second !== undefined) {
      const { x, y, zoom } = viewport.getState();
      gesture.current = {
        kind: "pinch",
        distance: Math.max(1, gap(first, second)),
        start: zoomDesignViewport({ x, y, zoom }, zoom, first),
      };
      setMoving(null);
      setMarquee(null);
      return;
    }
    const resizeHandle =
      isElementOfAnyWindow(event.target) && event.target.closest("[data-design-resize]") !== null;
    const box = placed.find((design) => design.id === id);
    if (resizeHandle && box !== undefined) {
      gesture.current = { kind: "resize", from: onCanvas(at), id: box.id, width: box.width };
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
    gesture.current = { kind: "press", from: at, id, add: event.shiftKey || event.metaKey };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const at = onScreen(event);
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, at);
    const current = gesture.current;
    if (current === null) {
      const id = designUnder(event.target);
      const picks =
        tool === "comment" || (tool === "select" && pickedHere !== null && id === pickedHere.id);
      if (event.buttons === 0) hoverElement(picks ? id : null, at);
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
        return setViewport(zoomDesignViewport(current.start, zoom, first));
      }
      case "resize": {
        const width = Math.round(current.width + onCanvas(at).x - current.from.x);
        const isFile = placed.some((design) => design.id === current.id && design.isFile);
        const least = isFile ? DESIGN_FILE_MIN_WIDTH : DESIGN_MIN_WIDTH;
        return setResizing({
          id: current.id,
          width: Math.min(DESIGN_MAX_WIDTH, Math.max(least, width)),
        });
      }
      case "press": {
        if (gap(at, current.from) < DRAG_THRESHOLD_PX) return;
        const from = onCanvas(current.from);
        if (current.id === null) {
          gesture.current = { kind: "marquee", from, kept: current.add ? selection : [] };
          return;
        }
        if (!canEdit) return pan(event, null);
        const ids = selection.includes(current.id) ? selection : [current.id];
        if (ids !== selection) select(ids);
        gesture.current = { kind: "move", from, ids };
        return;
      }
      case "move": {
        const to = onCanvas(at);
        return setMoving({
          ids: current.ids,
          by: { x: Math.round(to.x - current.from.x), y: Math.round(to.y - current.from.y) },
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
    if (current === null || !committed) return;
    if (current.kind === "pan" && current.tap !== null) {
      select(current.tap === "" ? [] : [current.tap]);
    }
    if (current.kind === "press") {
      const { id } = current;
      if (id === null) return select([]);
      if (current.add) {
        return select(
          selection.includes(id) ? selection.filter((other) => other !== id) : [...selection, id],
        );
      }
      if (pickedHere?.id === id) return pick(id, current.from);
      return select([id]);
    }
    if (current.kind === "move" && moving !== null && (moving.by.x !== 0 || moving.by.y !== 0)) {
      onChange(
        designs
          .filter(({ id }) => moving.ids.includes(id))
          .map(({ id, x, y }) => ({ id, x: x + moving.by.x, y: y + moving.by.y })),
      );
      viewport.setState({ fitted: false });
    }
    if (current.kind === "resize" && resizing !== null) {
      const design = designs.find(({ id }) => id === resizing.id);
      if (design !== undefined) onChange([{ id: design.id, width: resizing.width }]);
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
  /** Returns whether the canvas used the key. */
  const handleKey = (event: ReactKeyboardEvent<HTMLDivElement>): boolean => {
    if (event.nativeEvent.isComposing || event.altKey) return false;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.metaKey || event.ctrlKey) {
      if (key === "d" && canEdit && workspace !== undefined && selected.length === 1) {
        workspace.onDuplicate(selected[0]!);
        return true;
      }
      if (key !== "a") return false;
      select(designs.map(({ id }) => id));
      return true;
    }
    if (key === " ") {
      setSpaceHeld(true);
      return true;
    }
    const arrow = ARROWS[key];
    if (arrow !== undefined) {
      const distance = event.shiftKey ? 100 : 10;
      if (selected.length > 0 && canEdit) {
        onChange(
          selected.map(({ id, x, y }) => ({
            id,
            x: x + arrow.x * distance,
            y: y + arrow.y * distance,
          })),
        );
        viewport.setState({ fitted: false });
      } else {
        const { x, y, zoom } = viewport.getState();
        setViewport({ x: x - arrow.x * distance * 4, y: y - arrow.y * distance * 4, zoom });
      }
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
        step(key === "]" ? 1 : -1);
        return true;
      case "Delete":
      case "Backspace":
        if (selected.length === 0) return false;
        remove(selected);
        return true;
      case "Escape":
        if (pickedHere !== null) setPicked(null);
        else if (selection.length > 0) select([]);
        else if (tool !== "select") changeTool("select");
        else return false;
        return true;
      default:
        return false;
    }
  };

  const attachSurface = (surface: HTMLDivElement) => {
    surfaceRef.current = surface;
    surface.addEventListener("wheel", onWheel, { passive: false });
    const stopObserving = observeResize(surface, ([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    return () => {
      surfaceRef.current = null;
      surface.removeEventListener("wheel", onWheel);
      stopObserving();
    };
  };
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
    if (next !== "" && next !== design.title) onChange([{ id: design.id, title: next }]);
    focusSurface();
  });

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
      onPaste={(event) => {
        const pasted = [...event.clipboardData.files];
        if (!canEdit || pasted.length === 0) return;
        event.preventDefault();
        addFiles(pasted, null);
      }}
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
        onPointerLeave={clearHover}
        onDoubleClick={(event) => {
          // The canvas captured the pointer, so the event names it instead of what was clicked.
          const target = event.currentTarget.ownerDocument.elementFromPoint(
            event.clientX,
            event.clientY,
          );
          const id = target === null ? null : designUnder(target);
          if (target === null || id === null || tool !== "select" || !canEdit) return;
          if (target.closest("[data-design-label]") !== null) setRenaming(id);
          else if (placed.some((design) => design.id === id && design.isFile)) fit([id]);
          else pick(id, onScreen(event));
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          const id = designUnder(event.target);
          const ids = id === null || selection.includes(id) ? selection : [id];
          if (ids !== selection) select(ids);
          void openMenu(
            designs.filter((design) => ids.includes(design.id)),
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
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
        }}
        onBlur={() => setSpaceHeld(false)}
      >
        <div
          ref={attachWorld}
          className="group/canvas absolute top-0 left-0 size-0 origin-top-left"
        >
          {placed.map(({ design, x, y, width, height }) => (
            <DesignFrame
              key={design.id}
              environmentId={props.environmentId}
              design={design}
              x={x}
              y={y}
              width={width}
              height={height}
              live={live.has(design.id)}
              selected={selection.includes(design.id)}
              interactive={tool === "interact" && !spaceHeld}
              hovered={hovered?.id === design.id ? hovered.element : null}
              picked={pickedHere?.id === design.id ? pickedHere.element : null}
              resizable={
                canEdit &&
                tool === "select" &&
                selected.length === 1 &&
                selected[0] === design &&
                (design.file === null || design.file.width !== null)
              }
              renaming={renaming === design.id}
              onRename={onRename}
              onHeight={onHeight}
              onEscape={onEscape}
              agents={
                workspace?.agents.filter(({ designIds }) => designIds.includes(design.id)) ??
                NO_AGENTS
              }
            />
          ))}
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
            <div
              key={row.group}
              className="pointer-events-none absolute"
              style={{ left: row.x, top: row.y }}
            >
              <span
                className="absolute bottom-0 left-0 origin-bottom-left whitespace-nowrap pb-7 font-semibold text-foreground text-sm group-data-far/canvas:pb-1"
                style={{ transform: "scale(var(--design-scale))" }}
                dir={textDirection(row.group)}
              >
                {row.group}
              </span>
            </div>
          ))}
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
            onWidth={(width) => onChange([{ id: selected[0]!.id, width }])}
            onStar={(starred) => onChange(selected.map(({ id }) => ({ id, starred })))}
            onMore={(event: ReactMouseEvent) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              void openMenu(
                selected,
                { x: bounds.left, y: bounds.bottom },
                contextMenuSourceOf(event),
              );
            }}
            onClose={() => {
              if (pickedHere !== null) setPicked(null);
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
          onAddFiles={() => filesRef.current?.click()}
          onOpenWorkspace={props.onOpenWorkspace}
        />
      </div>
    </div>
  );
}
