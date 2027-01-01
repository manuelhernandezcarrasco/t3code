import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  applyCanvasEdits,
  type CanvasEdits,
  invertCanvasEdits,
} from "@t3tools/client-runtime/state/designs";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { AssetResource } from "@t3tools/contracts/assets";
import type {
  CanvasPageId,
  DesignId,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts/baseSchemas";
import {
  type Design,
  type DesignCopyInput,
  type DesignElementEdit,
  DesignError,
  type DesignFile,
  type DesignNote,
} from "@t3tools/contracts/design";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useStore } from "zustand";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { randomUUID } from "~/lib/utils";
import { assetEnvironment } from "~/state/assets";
import { designEnvironment } from "~/state/designs";
import { useEnvironmentQuery } from "~/state/query";
import { readPreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import { toastManager } from "../ui/toast";
import { type DesignStep, designHistoryStore, recordDesignStep } from "./designHistoryStore";
import { designFileDownload, designPageResource } from "./designPageSource";

const isRefusal = Schema.is(DesignError);

/** A change the canvas already shows while the server saves it. */
interface PendingChange {
  readonly id: string;
  readonly edits: CanvasEdits;
  /** When the server saved it; designs it has changed carry at least this time. */
  readonly savedAt: string | undefined;
}

/** A project's canvas, with this client's own changes shown before the server confirms them. */
export function useDesignCanvas(environmentId: EnvironmentId, projectId: ProjectId | null) {
  const gt = useGT();
  const messages = useMessages();
  const { data, error } = useEnvironmentQuery(
    projectId === null ? null : designEnvironment.canvas({ environmentId, input: { projectId } }),
  );
  const canEdit = useAtomValue(designEnvironment.update.permissionAtom(environmentId));
  const update = useAtomCommand(designEnvironment.update, { reportFailure: false });
  const copyDesigns = useAtomCommand(designEnvironment.copy, { reportFailure: false });
  const createNote = useAtomCommand(designEnvironment.addNote, { reportFailure: false });
  const editElement = useAtomCommand(designEnvironment.edit, { reportFailure: false });
  const takeImage = useAtomCommand(designEnvironment.image, { reportFailure: false });
  const history = designHistoryStore(environmentId, projectId);
  const canUndo = useStore(history, ({ past }) => past.length > 0);
  const canRedo = useStore(history, ({ future }) => future.length > 0);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const [pending, setPending] = useState<ReadonlyArray<PendingChange>>([]);
  const isShown = ({ edits, savedAt }: PendingChange) => {
    if (savedAt === undefined) return true;
    const edited = new Set<string>(
      [...(edits.changes ?? []), ...(edits.pages ?? [])].map(({ id }) => id),
    );
    return [...(data?.designs ?? []), ...(data?.pages ?? [])].some(
      ({ id, updatedAt }) => updatedAt < savedAt && edited.has(id),
    );
  };
  const canvas =
    data === null
      ? null
      : pending.filter(isShown).reduce((shown, { edits }) => applyCanvasEdits(shown, edits), data);

  const report = (
    title: string,
    failure: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
  ) => {
    if (isAtomCommandInterrupted(failure)) return;
    toastManager.add({
      type: "error",
      title,
      description:
        errorDisplayMessage(squashAtomCommandFailure(failure), messages) ?? gt`An error occurred.`,
    });
  };
  /** The server refuses what can never be done, so trying that again is no use. */
  const apply = async (edits: CanvasEdits): Promise<"saved" | "refused" | "failed"> => {
    if (projectId === null) return "failed";
    const { changes = [], pages = [] } = edits;
    if (changes.length === 0 && pages.length === 0) return "saved";
    const id = randomUUID();
    setPending((current) => [...current.filter(isShown), { id, edits, savedAt: undefined }]);
    const result = await update({ environmentId, input: { projectId, changes, pages } });
    if (result._tag === "Success") {
      const savedAt = result.value.updatedAt;
      setPending((current) =>
        current.map((entry) => (entry.id === id ? { ...entry, savedAt } : entry)),
      );
      return "saved";
    }
    setPending((current) => current.filter((entry) => entry.id !== id));
    report(gt`The canvas could not be changed`, result);
    return isRefusal(squashAtomCommandFailure(result)) ? "refused" : "failed";
  };
  const pageOf = (edits: CanvasEdits) =>
    canvas?.designs.find(({ id }) => edits.changes?.some((edited) => edited.id === id))?.pageId ??
    null;
  const change = async (edits: CanvasEdits) => {
    if (canvas === null) return;
    const step = { undo: invertCanvasEdits(canvas, edits), redo: edits, pageId: pageOf(edits) };
    recordDesignStep(history, step);
    if ((await apply(edits)) === "saved") return;
    history.setState(({ past }) => ({ past: past.filter((one) => one !== step) }));
  };
  /** Undoes exactly these edits, whatever the user did since. */
  const takeBack = async (edits: CanvasEdits) => {
    const step = history.getState().past.find(({ redo }) => redo === edits);
    if (step === undefined) return;
    history.setState(({ past }) => ({ past: past.filter((one) => one !== step) }));
    await apply(step.undo);
  };
  /** Undoing takes what was added off the canvas again. */
  const recordAdded = (ids: ReadonlyArray<DesignId>, pageId: CanvasPageId | null) => {
    if (ids.length === 0) return;
    recordDesignStep(history, {
      undo: { changes: ids.map((id) => ({ id, deleted: true })) },
      redo: { changes: ids.map((id) => ({ id, deleted: false })) },
      pageId,
    });
  };
  /** An agent may have drawn a version since, which going back to an older one would hide. */
  const isOutdated = (from: CanvasEdits, to: CanvasEdits) =>
    (to.changes ?? []).some(({ id, revision }) => {
      const before = from.changes?.find((edited) => edited.id === id)?.revision;
      const shown = canvas?.designs.find((design) => design.id === id)?.revision;
      return (
        revision !== undefined && shown !== undefined && before !== undefined && shown > before
      );
    });
  /** Takes a step back or forward and returns it, so the canvas can open the page it is on. */
  const travel = (by: "undo" | "redo"): DesignStep | null => {
    const { past, future } = history.getState();
    const step = by === "undo" ? past.at(-1) : future.at(-1);
    if (step === undefined) return null;
    const [from, to] = by === "undo" ? [step.redo, step.undo] : [step.undo, step.redo];
    const outdated = isOutdated(from, to);
    const kept = outdated ? [] : [step];
    history.setState(
      by === "undo"
        ? { past: past.slice(0, -1), future: [...future, ...kept] }
        : { past: [...past, ...kept], future: future.slice(0, -1) },
    );
    if (outdated) {
      toastManager.add({
        type: "info",
        title: gt`An agent changed this design since, so that step was skipped`,
      });
      return null;
    }
    void apply(to).then((outcome) => {
      if (outcome === "saved") return;
      const again = outcome === "failed" ? [step] : [];
      history.setState(({ past: done, future: undone }) =>
        by === "undo"
          ? { past: [...done, ...again], future: undone.filter((one) => one !== step) }
          : { past: done.filter((one) => one !== step), future: [...undone, ...again] },
      );
    });
    return step;
  };
  /** Resolves to the ids of the copies, in the order of the originals. */
  const copy = async (
    input: Omit<DesignCopyInput, "projectId">,
  ): Promise<ReadonlyArray<DesignId>> => {
    if (projectId === null) return [];
    const result = await copyDesigns({ environmentId, input: { projectId, ...input } });
    if (result._tag === "Failure") {
      report(gt`The copy could not be added`, result);
      return [];
    }
    recordAdded(result.value.ids, input.pageId);
    return result.value.ids;
  };
  const addNote = async (pageId: CanvasPageId, note: DesignNote, at: { x: number; y: number }) => {
    if (projectId === null) return null;
    const result = await createNote({ environmentId, input: { projectId, pageId, note, ...at } });
    if (result._tag === "Failure") {
      report(gt`The note could not be added`, result);
      return null;
    }
    recordAdded([result.value.design.id], pageId);
    return result.value.design;
  };
  /** Resolves to the design with its new version, or null when the page stays as it was. */
  const edit = async (
    design: Design,
    revision: number,
    change: DesignElementEdit,
  ): Promise<Design | null> => {
    if (projectId === null) return null;
    const { id, pageId } = design;
    const result = await editElement({
      environmentId,
      input: { projectId, id, revision, edit: change },
    });
    if (result._tag === "Failure") {
      report(gt`That could not be changed`, result);
      return null;
    }
    recordDesignStep(history, {
      undo: { changes: [{ id, revision }] },
      redo: { changes: [{ id, revision: result.value.design.revision }] },
      pageId,
    });
    return result.value.design;
  };
  const image = async (design: Design, scale: 1 | 2): Promise<Blob> => {
    if (projectId === null) throw new Error(gt`An error occurred.`);
    const result = await takeImage({ environmentId, input: { projectId, id: design.id, scale } });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    if (!result.value.complete) {
      toastManager.add({
        type: "warning",
        title: gt`The picture ends before the page does`,
        description: gt`The page is taller than a picture can be.`,
      });
    }
    // Not fetched as a data URL, which the desktop app's policy blocks.
    const bytes = Uint8Array.from(atob(result.value.png), (char) => char.charCodeAt(0));
    return new Blob([bytes], { type: "image/png" });
  };
  /** Takes designs off another project's canvas, after they moved to this one. */
  const removeElsewhere = async (from: ProjectId, ids: ReadonlyArray<DesignId>) => {
    const result = await update({
      environmentId,
      input: { projectId: from, changes: ids.map((id) => ({ id, deleted: true })), pages: [] },
    });
    if (result._tag === "Failure") return report(gt`The canvas could not be changed`, result);
    recordDesignStep(designHistoryStore(environmentId, from), {
      undo: { changes: ids.map((id) => ({ id, deleted: false })) },
      redo: { changes: ids.map((id) => ({ id, deleted: true })) },
      pageId: null,
    });
  };

  const assetUrl = async (resource: AssetResource) => {
    const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
    if (!httpBaseUrl) return null;
    const result = await createAssetUrl({
      environmentId,
      input: { resource },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
  };

  return {
    canvas,
    pages: canvas?.pages ?? [],
    designs: canvas?.designs ?? [],
    agents: canvas?.agents ?? [],
    loading: projectId !== null && data === null && error === null,
    error: data === null ? error : null,
    environmentId,
    projectId,
    system: canvas?.system ?? null,
    canEdit,
    change,
    takeBack,
    recordAdded,
    undo: canUndo ? () => travel("undo") : null,
    redo: canRedo ? () => travel("redo") : null,
    copy,
    addNote,
    edit,
    image,
    removeElsewhere,
    pageUrl: (attachmentId: string, title: string) =>
      assetUrl(designPageResource(attachmentId, title)),
    fileDownloadUrl: (attachmentId: string, file: DesignFile) =>
      assetUrl(designFileDownload(attachmentId, file)),
  };
}

export type DesignCanvasSource = ReturnType<typeof useDesignCanvas>;
