import { useAtomValue } from "@effect/atom-react";
import {
  designAnnotation,
  designBuildRequest,
  designVariationsRequest,
} from "@t3tools/client-runtime/design-canvas";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { applyDesignChanges } from "@t3tools/client-runtime/state/designs";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { Design, DesignChange } from "@t3tools/contracts/design";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import type { DesignElement } from "@t3tools/shared/design";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  type ComposerImageAttachment,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { resolveAssetUrl } from "~/assets/assetUrls";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { randomUUID } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { useRightPanelStore } from "~/rightPanelStore";
import { assetEnvironment } from "~/state/assets";
import { designEnvironment } from "~/state/designs";
import { useEnvironmentQuery } from "~/state/query";
import { readPreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import { toastManager } from "../ui/toast";
import { DesignCanvasView } from "./DesignCanvasView";
import { DesignEmptyState } from "./DesignEmptyState";
import { designPageResource } from "./designPageSource";
import { designViewportStore } from "./designViewportStore";

/** A change the canvas already shows while the server saves it. */
interface PendingChange {
  readonly id: string;
  readonly changes: ReadonlyArray<DesignChange>;
  /** When the server saved it; designs it has changed carry at least this time. */
  readonly savedAt: string | undefined;
}

export function DesignPanel(props: {
  readonly threadRef: ScopedThreadRef;
  /** Null for a new thread that has no server thread yet, and so no canvas. */
  readonly serverThreadRef: ScopedThreadRef | null;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly onSendAnnotation: (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const view = useOwnerWindow();
  const { threadRef, serverThreadRef } = props;
  const { environmentId } = threadRef;
  const canvas = useEnvironmentQuery(
    serverThreadRef === null
      ? null
      : designEnvironment.canvas({
          environmentId,
          input: { threadId: serverThreadRef.threadId },
        }),
  );
  const canEdit = useAtomValue(designEnvironment.update.permissionAtom(environmentId));
  const update = useAtomCommand(designEnvironment.update, { reportFailure: false });
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const [viewport] = useState(() => designViewportStore(scopedThreadKey(threadRef)));
  const [pending, setPending] = useState<ReadonlyArray<PendingChange>>([]);
  const { data } = canvas;
  const isShown = ({ changes, savedAt }: PendingChange) =>
    savedAt === undefined ||
    (data?.designs ?? []).some(
      ({ id, updatedAt }) => updatedAt < savedAt && changes.some((change) => change.id === id),
    );
  const designs =
    data === null
      ? []
      : applyDesignChanges(
          data,
          pending.filter(isShown).flatMap(({ changes }) => changes),
        ).designs;

  const change = async (changes: ReadonlyArray<DesignChange>) => {
    if (serverThreadRef === null || changes.length === 0) return;
    const id = randomUUID();
    setPending((current) => [...current.filter(isShown), { id, changes, savedAt: undefined }]);
    const result = await update({
      environmentId,
      input: { threadId: serverThreadRef.threadId, changes },
    });
    if (result._tag === "Success") {
      const savedAt = result.value.updatedAt;
      setPending((current) =>
        current.map((entry) => (entry.id === id ? { ...entry, savedAt } : entry)),
      );
      return;
    }
    setPending((current) => current.filter((entry) => entry.id !== id));
    if (isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`The canvas could not be changed`,
      description:
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
    });
  };

  /** Hands a prompt to the composer, where the user picks a model, adds images and sends it. */
  const write = (prompt: string) => {
    const store = useComposerDraftStore.getState();
    const current = store.getComposerDraft(props.composerDraftTarget)?.prompt.trimEnd() ?? "";
    store.setPrompt(props.composerDraftTarget, current === "" ? prompt : `${current}\n\n${prompt}`);
    useRightPanelStore.getState().setMaximized(threadRef, false);
    requestWorkspaceFocus({ area: "composer" }, view.document);
  };
  const ask = (about: ReadonlyArray<Design>, element: DesignElement | null, comment: string) =>
    props.onSendAnnotation(
      designAnnotation({
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        designs: about,
        element,
        comment,
      }),
      null,
    );

  if (designs.length === 0) {
    return (
      <DesignEmptyState
        loading={serverThreadRef !== null && data === null && canvas.error === null}
        error={data === null ? canvas.error : null}
        canEdit={canEdit}
        onWrite={write}
      />
    );
  }
  return (
    <DesignCanvasView
      environmentId={environmentId}
      viewport={viewport}
      designs={designs}
      canEdit={canEdit}
      pageUrl={async (attachmentId, title) => {
        const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
        if (!httpBaseUrl) return null;
        const result = await createAssetUrl({
          environmentId,
          input: { resource: designPageResource(attachmentId, title) },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        return resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      }}
      onChange={(changes) => void change(changes)}
      onComment={ask}
      onVariations={(design, options) =>
        ask([design], null, designVariationsRequest(design, options))
      }
      onBuild={(chosen, note) => ask(chosen, null, designBuildRequest(chosen, note))}
      onNew={() => write("Draw a new design on the design canvas: ")}
    />
  );
}
