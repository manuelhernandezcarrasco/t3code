import type { DesignBounds, DesignGuide } from "@t3tools/client-runtime/design-arrange";
import { createStore, type StoreApi } from "zustand";

interface DesignDrag {
  readonly moving: {
    readonly ids: ReadonlySet<string>;
    readonly by: { readonly x: number; readonly y: number };
    /** Leaves the originals where they are. */
    readonly copy: boolean;
  } | null;
  readonly resizing: { readonly id: string; readonly width: number } | null;
  readonly guides: ReadonlyArray<DesignGuide>;
  readonly marquee: DesignBounds | null;
}

export type DesignDragStore = StoreApi<DesignDrag>;

export const NO_DRAG: DesignDrag = { moving: null, resizing: null, guides: [], marquee: null };

/** Kept outside React, as a drag writes every frame and only what it moves has to draw again. */
export const createDesignDragStore = (): DesignDragStore => createStore(() => NO_DRAG);

/** How far a design is from its place while it is dragged. */
export const dragOffset = ({ moving }: Pick<DesignDrag, "moving">, id: string) =>
  moving !== null && !moving.copy && moving.ids.has(id) ? moving.by : null;
