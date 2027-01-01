import {
  alignDesigns,
  type DesignAlignment,
  type DesignBounds,
  designBounds,
  distributeDesigns,
} from "@t3tools/client-runtime/design-arrange";
import {
  designName,
  designReferences,
  isDrawnDesign,
  shownDesignRevision,
} from "@t3tools/client-runtime/design-canvas";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { CanvasPage, Design, DesignRevision } from "@t3tools/contracts/design";
import {
  designHeight,
  designIdsIn,
  placeCopies,
  placeDesign,
  tidyDesigns,
} from "@t3tools/shared/design";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { plural, useGT, useMessages } from "gt-react";

import { writePngToClipboard, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { downloadTextFile } from "~/proposedPlan";

import { downloadMedia } from "../media/mediaContent";
import { toastManager } from "../ui/toast";
import { designClipboardStore } from "./designClipboardStore";
import { readDesignPage } from "./designPageSource";
import type { CanvasPages } from "./useCanvasPages";
import type { DesignCanvasSource } from "./useDesignCanvas";

interface Point {
  readonly x: number;
  readonly y: number;
}

/** A design where it shows now, as tall as its live page. */
export interface PlacedDesign extends DesignBounds {
  readonly id: string;
  readonly group: string | null;
  readonly design: Design;
  readonly attachmentId: string;
}

const PICTURE_SCALE = 2;
const NEW_NOTE = { text: "", color: "yellow" } as const;

/** What the user can do with designs, wherever they ask for it: a key, a menu or a button. */
export function useDesignActions(input: {
  readonly source: DesignCanvasSource;
  readonly page: CanvasPage;
  readonly pageActions: CanvasPages;
  readonly placed: ReadonlyArray<PlacedDesign>;
  readonly selected: ReadonlyArray<Design>;
  readonly onSelect: (ids: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { source, page, pageActions, placed, selected, onSelect } = input;
  const { canEdit, environmentId, projectId } = source;
  const chosen = placed.filter(({ id }) => selected.some((design) => design.id === id));
  const movable = chosen.filter(({ design }) => !design.locked);
  const change = (changes: Parameters<DesignCanvasSource["change"]>[0]["changes"]) => {
    if (canEdit && changes !== undefined && changes.length > 0) void source.change({ changes });
  };
  /** Where the user put them they are already in sight. */
  const showCopies = (ids: ReadonlyArray<string>, at: Point | null) => {
    if (ids.length === 0) return;
    if (at === null) pageActions.reveal(ids, { gently: true });
    else onSelect(ids);
  };
  const moved = (
    places: ReadonlyArray<{ readonly box: PlacedDesign } & Point>,
  ): ReadonlyArray<{ readonly id: Design["id"]; readonly x: number; readonly y: number }> =>
    places.flatMap(({ box: { design }, x, y }) =>
      design.x === x && design.y === y ? [] : [{ id: design.id, x, y }],
    );

  const copyOnto = async (
    designs: ReadonlyArray<Design>,
    options?: { readonly at?: Point; readonly revision?: number },
  ) => {
    if (!canEdit || designs.length === 0) return;
    const at = options?.at ?? null;
    const copies = await source.copy({
      pageId: page.id,
      ids: designs.map(({ id }) => id),
      at,
      ...(options?.revision === undefined ? {} : { revision: options.revision }),
    });
    showCopies(copies, at);
  };
  const remember = (cut: boolean) => {
    const taken = cut ? selected.filter(({ locked }) => !locked) : selected;
    if (projectId === null || taken.length === 0) return null;
    designClipboardStore.setState({
      copied: { environmentId, projectId, ids: taken.map(({ id }) => id), cut },
    });
    return designReferences(taken);
  };
  /** In front of what the page already has, and as they were among each other. */
  const onTop = (designs: ReadonlyArray<Design>, pageId: Design["pageId"]) => {
    const others = source.designs.filter(
      (design) => design.pageId === pageId && !designs.some(({ id }) => id === design.id),
    );
    const top = Math.max(-1, ...others.map(({ z }) => z)) + 1;
    return designs
      .toSorted((a, b) => a.z - b.z)
      .map((design, index) => ({ design, z: top + index }));
  };
  /** Moves what was cut here as one block, which keeps its versions and its agents. */
  const moveHere = (ids: ReadonlyArray<string>, at: Point | null) => {
    const moving = source.designs.flatMap((design) =>
      ids.includes(design.id)
        ? [
            {
              ...design,
              height: designHeight({ ...design, height: shownDesignRevision(design)?.height ?? 0 }),
            },
          ]
        : [],
    );
    if (moving.length === 0) return;
    const block = designBounds(moving);
    const spot =
      at ??
      placeCopies(
        placed.filter(({ id }) => !ids.includes(id)),
        block,
      );
    change(
      onTop(moving, page.id).map(({ design: { id, x, y }, z }) => ({
        id,
        pageId: page.id,
        x: Math.round(x - block.x + spot.x),
        y: Math.round(y - block.y + spot.y),
        z,
      })),
    );
    showCopies(ids, at);
  };
  /** Returns whether the text named designs. */
  const pasteReferences = (text: string, at: Point | null = null): boolean => {
    const named = designIdsIn(text);
    const lines = text.split("\n").filter((line) => line.trim() !== "");
    if (!canEdit || named.length === 0 || lines.length !== named.length) return false;
    const { copied } = designClipboardStore.getState();
    const known = copied?.environmentId === environmentId ? copied.ids : [];
    const ids = known.filter((id) => named.includes(id));
    const cut = copied?.cut === true && ids.length === named.length;
    if (cut) designClipboardStore.setState({ copied: null });
    if (cut && copied.projectId === projectId) {
      moveHere(ids, at);
      return true;
    }
    void source
      .copy({ pageId: page.id, ids: named as ReadonlyArray<Design["id"]>, at })
      .then(async (copies) => {
        if (cut && copies.length > 0) await source.removeElsewhere(copied.projectId, ids);
        // Nothing moved, so what was cut can still be pasted.
        else if (cut) designClipboardStore.setState((now) => ({ copied: now.copied ?? copied }));
        showCopies(copies, at);
      });
    return true;
  };

  const remove = (removed: ReadonlyArray<Design>) => {
    const gone = removed.filter(({ locked }) => !locked);
    if (!canEdit || gone.length === 0) return;
    const edits = { changes: gone.map(({ id }) => ({ id, deleted: true })) };
    void source.change(edits);
    onSelect([]);
    const count = gone.length;
    const toastId = toastManager.add({
      type: "info",
      title:
        count === 1
          ? gt`Deleted ${{ title: gone[0] === undefined ? "" : designName(gone[0]) }}`
          : gt`${plural({ count }, { one: "Design deleted", other: "Designs deleted" })}`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          void source.takeBack(edits);
          toastManager.close(toastId);
        },
      },
    });
  };

  const unavailable = (error: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`Page unavailable`,
      description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
    });
  const withUrl = (
    design: Design,
    urlOf: (revision: DesignRevision) => Promise<string | null>,
    use: (url: string) => Promise<unknown>,
  ) => {
    const revision = shownDesignRevision(design);
    if (revision === undefined) return;
    void urlOf(revision)
      .then(async (url) => {
        if (url === null) throw new Error(gt`Reconnect to the environment and try again.`);
        await use(url);
      })
      .catch(unavailable);
  };
  const withPage = (design: Design, use: (html: string) => void | Promise<unknown>) =>
    withUrl(
      design,
      ({ attachmentId }) => source.pageUrl(attachmentId, design.title),
      async (url) => use(await readDesignPage(url)),
    );

  /** Opening the page to take its picture takes a few seconds. */
  const withProgress = (work: () => Promise<unknown>, done: string) => {
    const toastId = toastManager.add({
      type: "loading",
      title: gt`Taking a picture of the page…`,
      timeout: 0,
    });
    void work()
      .then(
        () => toastManager.add({ type: "success", title: done }),
        (error: unknown) =>
          toastManager.add({
            type: "error",
            title: gt`The picture could not be taken`,
            description: thrownErrorMessage(error, messages) ?? gt`An error occurred.`,
          }),
      )
      .finally(() => toastManager.close(toastId));
  };

  const order = (where: "front" | "back") => {
    const others = placed.filter(({ id }) => !chosen.some((one) => one.id === id));
    if (chosen.length === 0 || others.length === 0) return;
    const sorted = chosen.toSorted((a, b) => a.design.z - b.design.z);
    const edge =
      where === "front"
        ? Math.max(...others.map(({ design }) => design.z)) + 1
        : Math.min(...others.map(({ design }) => design.z)) - sorted.length;
    change(sorted.map(({ design }, index) => ({ id: design.id, z: edge + index })));
  };

  return {
    movable,
    change,
    remember,
    pasteReferences,
    /** Pastes what was copied in this window, without asking for the system clipboard. */
    pasteAt: (at: Point) => {
      const { copied } = designClipboardStore.getState();
      if (copied === null) return;
      pasteReferences(copied.ids.map((id) => `t3-design:${id}`).join("\n"), at);
    },
    copyOnto,
    duplicate: () => void copyOnto(selected),
    remove,
    order,
    moveTo: (pageId: Design["pageId"]) =>
      change(
        onTop(
          movable.map(({ design }) => design),
          pageId,
        ).map(({ design: { id }, z }) => ({ id, pageId, z })),
      ),
    nudge: (by: Point) =>
      change(movable.map(({ design: { id, x, y } }) => ({ id, x: x + by.x, y: y + by.y }))),
    align: (alignment: DesignAlignment) => change(moved(alignDesigns(movable, alignment))),
    distribute: (axis: "x" | "y") => change(moved(distributeDesigns(movable, axis))),
    /** Lines up everything on the page, or several selected designs where they are. */
    tidy: () => {
      const several = movable.length > 1;
      const tidied = several ? movable : placed.filter(({ design }) => !design.locked);
      if (tidied.length === 0) return;
      const corner = several ? designBounds(tidied) : { x: 0, y: 0 };
      change(
        moved(
          tidyDesigns(tidied).map(({ design, x, y }) => ({
            box: design,
            x: x + corner.x,
            y: y + corner.y,
          })),
        ),
      );
    },
    lock: (locked: boolean) => change(selected.map(({ id }) => ({ id, locked }))),
    /** Returns the name, for the user to change. */
    group: (): string | null => {
      if (!canEdit || selected.length === 0) return null;
      const taken = new Set(source.designs.map((design) => design.group));
      let number = 1;
      while (taken.has(gt`Group ${{ number }}`)) number += 1;
      const group = gt`Group ${{ number }}`;
      change(selected.map(({ id }) => ({ id, group })));
      return group;
    },
    ungroup: () =>
      change(selected.flatMap(({ id, group }) => (group === null ? [] : [{ id, group: null }]))),
    addNote: async (middle: Point) => {
      const size = { file: null, note: NEW_NOTE, width: 480, height: 0 };
      const at = { x: middle.x - size.width / 2, y: middle.y - designHeight(size) / 2 };
      const note = await source.addNote(page.id, NEW_NOTE, {
        x: Math.round(at.x),
        y: Math.round(at.y),
      });
      return note?.id ?? null;
    },
    pasteNote: async (text: string) => {
      const note = { ...NEW_NOTE, text };
      const size = { file: null, note, width: 480, height: 0 };
      const added = await source.addNote(
        page.id,
        note,
        placeDesign(placed, null, { ...size, height: designHeight(size) }),
      );
      if (added !== null) pageActions.reveal([added.id], { gently: true });
    },
    copyHtml: (design: Design) => withPage(design, (html) => writeTextToClipboard(html)),
    downloadHtml: (design: Design) =>
      withPage(design, (html) =>
        downloadTextFile(htmlRenderFileName(design.title), html, "text/html"),
      ),
    downloadFile: (design: Design) =>
      withUrl(
        design,
        ({ attachmentId }) =>
          design.file === null
            ? Promise.resolve(null)
            : source.fileDownloadUrl(attachmentId, design.file),
        (url) => downloadMedia(url, design.file?.name ?? design.title),
      ),
    copyPicture: (design: Design) =>
      withProgress(
        () => writePngToClipboard(() => source.image(design, PICTURE_SCALE)),
        gt`Copied as a picture`,
      ),
    downloadPictures: (designs: ReadonlyArray<Design>) =>
      withProgress(
        async () => {
          for (const design of designs.filter(isDrawnDesign)) {
            const url = URL.createObjectURL(await source.image(design, PICTURE_SCALE));
            await downloadMedia(url, htmlRenderFileName(design.title).replace(/\.html$/, ".png"));
            URL.revokeObjectURL(url);
          }
        },
        gt`Saved as a picture`,
      ),
  };
}

export type DesignActions = ReturnType<typeof useDesignActions>;
