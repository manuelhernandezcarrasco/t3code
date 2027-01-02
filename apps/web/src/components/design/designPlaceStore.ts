import { CanvasPageId, type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { CanvasPage, Design } from "@t3tools/contracts/design";
import * as Schema from "effect/Schema";
import { createStore, type StoreApi } from "zustand";

import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";

interface DesignPlace {
  readonly pageId: CanvasPageId | null;
  /** Shows until the server's canvas lists `pageId`, which a page just added is not on yet. */
  readonly from: CanvasPageId | null;
  /** Designs to open the page of, select and zoom to once the canvas has them. */
  readonly reveal: ReadonlyArray<string> | null;
  /** Only moves the canvas when they are out of sight, as after pasting them. */
  readonly gently: boolean;
}

export type DesignPlaceStore = StoreApi<DesignPlace>;

const stores = new Map<string, DesignPlaceStore>();
const LastPage = Schema.NullOr(CanvasPageId);

function readLastPage(key: string) {
  try {
    return getLocalStorageItem(key, LastPage);
  } catch {
    return null;
  }
}

/** Which page of a project's canvas shows, in T3 Design and beside its threads. */
export function designPlaceStore(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): DesignPlaceStore {
  const key = `t3code:design-page:v1:${environmentId}:${projectId}`;
  const existing = stores.get(key);
  if (existing !== undefined) return existing;
  const store = createStore<DesignPlace>(() => ({
    pageId: readLastPage(key),
    from: null,
    reveal: null,
    gently: false,
  }));
  store.subscribe(({ pageId }, before) => {
    if (pageId === before.pageId) return;
    try {
      setLocalStorageItem(key, pageId, LastPage);
    } catch {
      // Without storage the canvas opens on its first page next time.
    }
  });
  stores.set(key, store);
  return store;
}

export function shownCanvasPage(
  pages: ReadonlyArray<CanvasPage>,
  designs: ReadonlyArray<Design>,
  place: DesignPlace,
): CanvasPage | null {
  const revealed = designs.find(({ id }) => place.reveal?.includes(id));
  const byId = (id: CanvasPageId | null | undefined) => pages.find((page) => page.id === id);
  return byId(revealed?.pageId) ?? byId(place.pageId) ?? byId(place.from) ?? pages[0] ?? null;
}
