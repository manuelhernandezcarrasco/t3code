import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { CanvasEdits } from "@t3tools/client-runtime/state/designs";
import type { CanvasPageId, EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { CanvasPage, Design } from "@t3tools/contracts/design";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useStore } from "zustand";

import { designEnvironment } from "~/state/designs";
import { useAtomCommand } from "~/state/use-atom-command";

import { toastManager } from "../ui/toast";
import { designPlaceStore, shownCanvasPage } from "./designPlaceStore";

const NAME_LENGTH = 80;

/** The page that shows, and everything the user does with pages. */
export function useCanvasPages(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly pages: ReadonlyArray<CanvasPage>;
  /** Of every page. */
  readonly designs: ReadonlyArray<Design>;
  readonly change: (edits: CanvasEdits) => Promise<void>;
  readonly takeBack: (edits: CanvasEdits) => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, projectId, pages, designs, change, takeBack } = input;
  const addPage = useAtomCommand(designEnvironment.addPage, { reportFailure: false });
  const [store] = useState(() => designPlaceStore(environmentId, projectId));
  const place = useStore(store);
  const shown = shownCanvasPage(pages, designs, place);

  const open = (pageId: CanvasPageId) =>
    store.setState({ pageId, from: shown?.id ?? null, reveal: null });
  /** Without a name the page gets the next free number. */
  const add = async (options?: { readonly name: string; readonly copyOf: CanvasPageId }) => {
    let number = pages.length + 1;
    while (pages.some(({ name }) => name === gt`Page ${{ number }}`)) number += 1;
    const result = await addPage({
      environmentId,
      input: { projectId, name: gt`Page ${{ number }}`, ...options },
    });
    if (result._tag === "Success") {
      open(result.value.page.id);
      return result.value.page;
    }
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`The page could not be added`,
        description:
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
      });
    }
    return null;
  };

  return {
    shown,
    open,
    add,
    reveal: (ids: ReadonlyArray<string>, options?: { readonly gently: boolean }) =>
      store.setState({ reveal: ids, gently: options?.gently === true }),
    gently: place.gently,
    /** The designs to reveal, once they are all here. */
    revealing:
      place.reveal !== null && place.reveal.every((id) => designs.some((d) => d.id === id))
        ? place.reveal
        : null,
    revealed: () => store.setState({ pageId: shown?.id ?? null, from: null, reveal: null }),
    duplicate: (page: CanvasPage) =>
      void add({
        name: gt`${{ title: page.name }} copy`.slice(0, NAME_LENGTH).trim(),
        copyOf: page.id,
      }),
    rename: (page: CanvasPage, name: string) =>
      void change({ pages: [{ id: page.id, name: name.slice(0, NAME_LENGTH).trim() }] }),
    move: (page: CanvasPage, position: number) =>
      void change({ pages: [{ id: page.id, position }] }),
    /** Opens the page before or after the one that shows. */
    step: (by: 1 | -1) => {
      const next = pages[pages.findIndex(({ id }) => id === shown?.id) + by];
      if (next !== undefined) open(next.id);
    },
    remove: (page: CanvasPage) => {
      const position = pages.findIndex(({ id }) => id === page.id);
      const neighbor = pages[position + 1] ?? pages[position - 1];
      if (neighbor === undefined) return;
      if (page.id === shown?.id) open(neighbor.id);
      const edits = { pages: [{ id: page.id, deleted: true }] };
      void change(edits);
      const toastId = toastManager.add({
        type: "info",
        title: gt`Deleted ${{ title: page.name }}`,
        actionProps: {
          children: gt`Undo`,
          onClick: () => {
            void takeBack(edits).then(() => open(page.id));
            toastManager.close(toastId);
          },
        },
      });
    },
  };
}

export type CanvasPages = ReturnType<typeof useCanvasPages>;
