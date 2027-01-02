import {
  applyCanvasUpdate,
  type CanvasPageChange,
  type DesignCanvas,
  type DesignChange,
} from "@t3tools/contracts/design";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createDesignEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  return {
    canvas: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:designs:canvas",
      tag: WS_METHODS.designsSubscribe,
      transform: (updates) =>
        updates.pipe(
          Stream.mapAccum(
            (): DesignCanvas | null => null,
            (canvas, update) => {
              const next = applyCanvasUpdate(canvas, update);
              return [next, next === null ? [] : [next]] as const;
            },
          ),
        ),
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:update",
      tag: WS_METHODS.designsUpdate,
      scheduler,
      // Moves of one canvas land in the order they were made.
      concurrency: {
        mode: "serial" as const,
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.projectId]),
      },
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:create",
      tag: WS_METHODS.designsCreate,
      scheduler,
    }),
    capture: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:capture",
      tag: WS_METHODS.designsCapture,
      scheduler,
    }),
    addFile: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:add-file",
      tag: WS_METHODS.designsAddFile,
      scheduler,
    }),
    addNote: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:add-note",
      tag: WS_METHODS.designsAddNote,
      scheduler,
    }),
    copy: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:copy",
      tag: WS_METHODS.designsCopy,
      scheduler,
    }),
    edit: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:edit",
      tag: WS_METHODS.designsEdit,
      scheduler,
    }),
    image: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:image",
      tag: WS_METHODS.designsImage,
      scheduler,
    }),
    addPage: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:add-page",
      tag: WS_METHODS.designsAddPage,
      scheduler,
    }),
    assign: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:assign",
      tag: WS_METHODS.designsAssign,
      scheduler,
    }),
  };
}

export interface CanvasEdits {
  readonly changes?: ReadonlyArray<DesignChange>;
  readonly pages?: ReadonlyArray<CanvasPageChange>;
}

function applyPageChange(
  pages: DesignCanvas["pages"],
  { id, name, position, deleted }: CanvasPageChange,
): DesignCanvas["pages"] {
  const at = pages.findIndex((page) => page.id === id);
  const page = pages[at];
  if (page === undefined) return pages;
  const next = pages.filter((other) => other.id !== id);
  if (deleted !== true) next.splice(position ?? at, 0, { ...page, name: name ?? page.name });
  return next;
}

/** Shows edits before the server confirms them, so a dropped design does not jump back. */
export function applyCanvasEdits(
  canvas: DesignCanvas,
  { changes = [], pages = [] }: CanvasEdits,
): DesignCanvas {
  if (changes.length === 0 && pages.length === 0) return canvas;
  return {
    ...canvas,
    pages: pages.reduce(applyPageChange, canvas.pages),
    designs: canvas.designs.flatMap((design) => {
      const edits = changes.filter((change) => change.id === design.id);
      if (edits.length === 0) return [design];
      const { deleted, ...fields } = Object.assign({}, ...edits) as DesignChange;
      return deleted === true ? [] : [{ ...design, ...fields }];
    }),
  };
}

const valuesOf = <T extends object>(from: T, keys: ReadonlyArray<string>) =>
  Object.fromEntries(
    keys.filter((key) => key in from).map((key) => [key, from[key as keyof T]]),
  ) as Partial<T>;

/** The edits that bring back what the canvas shows now, for just what the given ones touch. */
export function invertCanvasEdits(
  canvas: DesignCanvas,
  { changes = [], pages = [] }: CanvasEdits,
): CanvasEdits {
  return {
    changes: changes.flatMap(({ id, deleted, ...fields }): DesignChange[] => {
      const design = canvas.designs.find((one) => one.id === id);
      // Not on the canvas: this brings it back, so undoing it takes it away again.
      if (design === undefined) return deleted === false ? [{ id, deleted: true }] : [];
      if (deleted === true) return [{ id, deleted: false }];
      const { note, ...before } = design;
      const keys = Object.keys(fields);
      return [
        {
          id,
          ...valuesOf(before, fields.pageId === undefined ? keys : [...keys, "x", "y"]),
          ...(keys.includes("note") && note !== null ? { note } : {}),
        },
      ];
    }),
    pages: pages.flatMap(({ id, name, position, deleted }): CanvasPageChange[] => {
      const at = canvas.pages.findIndex((page) => page.id === id);
      const page = canvas.pages[at];
      if (page === undefined) return deleted === false ? [{ id, deleted: true }] : [];
      if (deleted === true) return [{ id, deleted: false, position: at }];
      return [
        {
          id,
          ...(name === undefined ? {} : { name: page.name }),
          ...(position === undefined ? {} : { position: at }),
        },
      ];
    }),
  };
}
