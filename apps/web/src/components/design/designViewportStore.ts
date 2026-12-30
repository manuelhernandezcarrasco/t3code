import type { DesignViewport } from "@t3tools/client-runtime/design-canvas";
import type { CanvasPageId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createStore, type StoreApi } from "zustand";

export interface DesignViewportState extends DesignViewport {
  /**
   * Keeps every design, or the listed ones, in view until the user moves the canvas; Fit turns it
   * back on.
   */
  readonly fitted: boolean | ReadonlyArray<string>;
}

export type DesignViewportStore = StoreApi<DesignViewportState>;

const stores = new Map<string, DesignViewportStore>();
const MAX_REMEMBERED = 30;

/** Kept outside React: a pan writes every frame, and the canvas returns to it when reopened. */
export function designViewportStore(
  environmentId: EnvironmentId,
  pageId: CanvasPageId,
): DesignViewportStore {
  const canvasKey = JSON.stringify([environmentId, pageId]);
  const existing = stores.get(canvasKey);
  if (existing !== undefined) return existing;
  const store = createStore<DesignViewportState>(() => ({
    x: 0,
    y: 0,
    zoom: 0.4,
    fitted: true,
  }));
  stores.set(canvasKey, store);
  const [oldest] = stores.keys();
  if (stores.size > MAX_REMEMBERED && oldest !== undefined) stores.delete(oldest);
  return store;
}
