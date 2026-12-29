import type { DesignViewport } from "@t3tools/client-runtime/design-canvas";
import { createStore, type StoreApi } from "zustand";

export interface DesignViewportState extends DesignViewport {
  /** Follows new designs until the user moves the canvas; Fit turns it back on. */
  readonly fitted: boolean;
  /** A design to select and zoom to once the canvas shows it. */
  readonly reveal: string | null;
}

export type DesignViewportStore = StoreApi<DesignViewportState>;

const stores = new Map<string, DesignViewportStore>();
const MAX_REMEMBERED = 30;

/** Kept outside React: a pan writes every frame, and the canvas returns to it when reopened. */
export function designViewportStore(canvasKey: string): DesignViewportStore {
  const existing = stores.get(canvasKey);
  if (existing !== undefined) return existing;
  const store = createStore<DesignViewportState>(() => ({
    x: 0,
    y: 0,
    zoom: 0.4,
    fitted: true,
    reveal: null,
  }));
  stores.set(canvasKey, store);
  const [oldest] = stores.keys();
  if (stores.size > MAX_REMEMBERED && oldest !== undefined) stores.delete(oldest);
  return store;
}
