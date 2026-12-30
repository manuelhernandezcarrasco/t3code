import type { CanvasPageChange, DesignCanvas, DesignChange } from "@t3tools/contracts/design";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Atom from "effect/reactivity/Atom";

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
