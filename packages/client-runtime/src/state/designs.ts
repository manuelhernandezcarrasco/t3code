import type { DesignCanvas, DesignChange } from "@t3tools/contracts/design";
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
  return {
    canvas: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:designs:canvas",
      tag: WS_METHODS.designsSubscribe,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:update",
      tag: WS_METHODS.designsUpdate,
      scheduler: createAtomCommandScheduler(),
      // Moves of one canvas land in the order they were made.
      concurrency: {
        mode: "serial" as const,
        key: ({ environmentId, input }) => JSON.stringify([environmentId, input.threadId]),
      },
    }),
  };
}

/** Shows a change before the server confirms it, so a dropped design does not jump back. */
export function applyDesignChanges(
  canvas: DesignCanvas,
  changes: ReadonlyArray<DesignChange>,
): DesignCanvas {
  if (changes.length === 0) return canvas;
  return {
    ...canvas,
    designs: canvas.designs.flatMap((design) => {
      const edits = changes.filter((change) => change.id === design.id);
      if (edits.length === 0) return [design];
      const { deleted, ...fields } = Object.assign({}, ...edits) as DesignChange;
      return deleted === true ? [] : [{ ...design, ...fields }];
    }),
  };
}
