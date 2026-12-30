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

import {
  type ComposerImageAttachment,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { randomUUID } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import { useRightPanelStore } from "~/rightPanelStore";

import { CanvasPageMenu } from "./CanvasPageList";
import { DesignCanvasView } from "./DesignCanvasView";
import { DesignEmptyState } from "./DesignEmptyState";
import { designViewportStore } from "./designViewportStore";
import { useCanvasPages } from "./useCanvasPages";
import { useDesignCanvas } from "./useDesignCanvas";
import { useDesignFiles } from "./useDesignFiles";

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
  const { pages, designs, loading, error, canEdit, change, pageUrl, fileDownloadUrl } =
    useDesignCanvas(environmentId, projectId);
  const pageActions = useCanvasPages({ environmentId, projectId, pages, designs, change });
  const files = useDesignFiles(environmentId, projectId);
  const page = pageActions.shown;

  /** Hands a prompt to the composer, where the user picks a model, adds images and sends it. */
  const write = (prompt: string) => {
    const store = useComposerDraftStore.getState();
    const current = store.getComposerDraft(props.composerDraftTarget)?.prompt.trimEnd() ?? "";
    store.setPrompt(props.composerDraftTarget, current === "" ? prompt : `${current}\n\n${prompt}`);
    useRightPanelStore.getState().setMaximized(threadRef, false);
    requestWorkspaceFocus({ area: "composer" }, view.document);
  };
  const ask = (about: ReadonlyArray<Design>, element: DesignElement | null, comment: string) => {
    if (page === null) return;
    props.onSendAnnotation(
      designAnnotation({
        page,
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        designs: about,
        element,
        comment,
      }),
      null,
    );
  };
  const openWorkspace = () =>
    void navigate({ to: "/design", search: { env: environmentId, project: projectId } });

  if (page === null || (designs.length === 0 && pages.length === 1)) {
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
    <div className="relative flex min-h-0 flex-1 flex-col">
      <DesignCanvasView
        environmentId={environmentId}
        viewport={designViewportStore(environmentId, page.id)}
        page={page}
        pages={pages}
        pageActions={pageActions}
        designs={designs.filter(({ pageId }) => pageId === page.id)}
        files={files}
        fileDownloadUrl={fileDownloadUrl}
        canEdit={canEdit}
        pageUrl={pageUrl}
        onChange={(changes) => void change({ changes })}
        onComment={ask}
        onVariations={(design, options) =>
          ask([design], null, designVariationsRequest(design, options))
        }
        onBuild={(chosen, note) => ask(chosen, null, designBuildRequest(chosen, note))}
        onNew={() => write(`Draw a new design on the design canvas page "${page.name}": `)}
        onOpenWorkspace={openWorkspace}
      />
      <div className="absolute top-3 left-3">
        <CanvasPageMenu pages={pages} designs={designs} canEdit={canEdit} actions={pageActions} />
      </div>
    </div>
  );
}
