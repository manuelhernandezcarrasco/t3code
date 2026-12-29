import {
  designAnnotation,
  designBuildRequest,
  designVariationsRequest,
} from "@t3tools/client-runtime/design-canvas";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Design } from "@t3tools/contracts/design";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import type { DesignElement } from "@t3tools/shared/design";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import {
  type ComposerImageAttachment,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { randomUUID } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { useRightPanelStore } from "~/rightPanelStore";

import { DesignCanvasView } from "./DesignCanvasView";
import { DesignEmptyState } from "./DesignEmptyState";
import { designViewportStore } from "./designViewportStore";
import { useDesignCanvas } from "./useDesignCanvas";

/** The project's canvas beside a thread, where requests go to that thread's agent. */
export function DesignPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly onSendAnnotation: (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => void;
}) {
  const view = useOwnerWindow();
  const navigate = useNavigate();
  const { threadRef, projectId } = props;
  const { environmentId } = threadRef;
  const { designs, loading, error, canEdit, change, pageUrl } = useDesignCanvas(
    environmentId,
    projectId,
  );
  const [viewport] = useState(() => designViewportStore(environmentId, projectId));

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
  const openWorkspace = () =>
    void navigate({ to: "/design", search: { env: environmentId, project: projectId } });

  if (designs.length === 0) {
    return (
      <DesignEmptyState
        loading={loading}
        error={error}
        canEdit={canEdit}
        onWrite={write}
        onOpenWorkspace={openWorkspace}
      />
    );
  }
  return (
    <DesignCanvasView
      environmentId={environmentId}
      viewport={viewport}
      designs={designs}
      canEdit={canEdit}
      pageUrl={pageUrl}
      onChange={(changes) => void change(changes)}
      onComment={ask}
      onVariations={(design, options) =>
        ask([design], null, designVariationsRequest(design, options))
      }
      onBuild={(chosen, note) => ask(chosen, null, designBuildRequest(chosen, note))}
      onNew={() => write("Draw a new design on the design canvas: ")}
      onOpenWorkspace={openWorkspace}
    />
  );
}
