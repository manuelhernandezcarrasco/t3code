import type { DesignId, EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { createStore } from "zustand";

interface DesignClipboard {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly ids: ReadonlyArray<DesignId>;
  /** Pasting moves them, unlike copied ones. */
  readonly cut: boolean;
}

/**
 * What the user copied or cut on a canvas in this window. The system clipboard holds the same ids,
 * but reading it from a menu needs the user's permission.
 */
export const designClipboardStore = createStore<{ readonly copied: DesignClipboard | null }>(
  () => ({ copied: null }),
);
