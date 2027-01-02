import type { CanvasEdits } from "@t3tools/client-runtime/state/designs";
import type { CanvasPageId, EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { createStore, type StoreApi } from "zustand";

export interface DesignStep {
  readonly undo: CanvasEdits;
  readonly redo: CanvasEdits;
  /** Where the user made it, to go back there first. */
  readonly pageId: CanvasPageId | null;
}

interface DesignHistory {
  readonly past: ReadonlyArray<DesignStep>;
  readonly future: ReadonlyArray<DesignStep>;
}

const MAX_STEPS = 100;
const stores = new Map<string, StoreApi<DesignHistory>>();

/** The user's own changes to a project's canvas, which its views in this window share. */
export function designHistoryStore(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
): StoreApi<DesignHistory> {
  const key = JSON.stringify([environmentId, projectId]);
  const existing = stores.get(key);
  if (existing !== undefined) return existing;
  const store = createStore<DesignHistory>(() => ({ past: [], future: [] }));
  stores.set(key, store);
  return store;
}

export const recordDesignStep = (store: StoreApi<DesignHistory>, step: DesignStep) =>
  store.setState(({ past }) => ({ past: [...past, step].slice(-MAX_STEPS), future: [] }));
