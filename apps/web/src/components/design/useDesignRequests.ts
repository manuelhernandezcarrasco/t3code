import { type designAnnotation } from "@t3tools/client-runtime/design-canvas";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { CanvasPageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasPage, Design } from "@t3tools/contracts/design";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  formatComposerContextReference,
  sanitizeComposerContextLabel,
} from "@t3tools/shared/composerContextReferences";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { previewAnnotationContextRecord } from "~/lib/composerContextRecords";
import { newMessageId, newThreadId } from "~/lib/utils";
import { readThreadShell } from "~/state/entities";
import { designEnvironment } from "~/state/designs";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { toastManager } from "../ui/toast";

const TITLE_LENGTH = 60;

/** Hands work on the canvas to agents. Each agent is an ordinary thread of the project. */
export function useDesignRequests(input: {
  readonly project: EnvironmentProject;
  readonly runtimeMode: RuntimeMode;
  readonly modelSelection: ModelSelection | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { project, runtimeMode, modelSelection } = input;
  const { environmentId } = project;
  const assign = useAtomCommand(designEnvironment.assign, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [starting, setStarting] = useState<ReadonlyMap<ThreadId, string>>(new Map());

  const fail = (error: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`The agent did not get your message`,
      description: errorDisplayMessage(error, messages) ?? gt`An error occurred.`,
    });

  const release = (threadId: ThreadId, pageId: CanvasPageId) =>
    void assign({
      environmentId,
      input: { projectId: project.id, threadId, pageId, designIds: null },
    });

  /** Sends to `threadId`, or to a new agent when it is null. Resolves false when nothing was sent. */
  const send = async (request: {
    readonly threadId: ThreadId | null;
    /** The page the user is on. */
    readonly page: CanvasPage;
    readonly designs: ReadonlyArray<Design>;
    /** What to show as the subject, such as the title of the design. */
    readonly subject: string;
    readonly text: string;
    /** Names a new agent. Without one the server writes a title from the text. */
    readonly title?: string | undefined;
    readonly annotation: ReturnType<typeof designAnnotation>;
  }): Promise<boolean> => {
    const { designs, page, text } = request;
    const shell =
      request.threadId === null
        ? null
        : readThreadShell(scopeThreadRef(environmentId, request.threadId));
    if (request.threadId !== null && shell === null) {
      fail(new Error(gt`That agent's thread is no longer available.`));
      return false;
    }
    const model = shell?.modelSelection ?? modelSelection;
    if (model === null) {
      fail(new Error(gt`Set up a provider in Settings first.`));
      return false;
    }
    const threadId = request.threadId ?? newThreadId();
    const title = request.title ?? text.replace(/\s+/g, " ").slice(0, TITLE_LENGTH);
    // Before the thread starts, so the canvas shows who works on what from the first moment.
    if (shell === null) setStarting((current) => new Map(current).set(threadId, title));
    const assigned = await assign({
      environmentId,
      input: {
        projectId: project.id,
        threadId,
        pageId: page.id,
        designIds: designs.map(({ id }) => id),
      },
    });
    if (assigned._tag === "Failure") {
      if (!isAtomCommandInterrupted(assigned)) fail(squashAtomCommandFailure(assigned));
      return false;
    }
    const record = {
      ...previewAnnotationContextRecord(request.annotation),
      label: sanitizeComposerContextLabel(request.subject, "preview-annotation"),
    };
    const createdAt = new Date().toISOString();
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: `${formatComposerContextReference(record)} ${text}`,
          attachments: [],
          context: { version: 1, records: [record] },
        },
        modelSelection: model,
        createdAt,
        ...(shell === null
          ? {
              ...(request.title === undefined ? { titleSeed: title } : {}),
              runtimeMode,
              interactionMode: "default",
              bootstrap: {
                createThread: {
                  projectId: project.id,
                  title,
                  modelSelection: model,
                  runtimeMode,
                  interactionMode: "default",
                  branch: null,
                  worktreePath: null,
                  createdAt,
                },
              },
            }
          : {
              runtimeMode: shell.runtimeMode,
              interactionMode: shell.interactionMode,
              dispatchMode: "queue",
            }),
      },
    });
    if (result._tag === "Success") return true;
    if (shell === null) {
      release(threadId, page.id);
    }
    if (!isAtomCommandInterrupted(result)) fail(squashAtomCommandFailure(result));
    return false;
  };

  return { send, release, starting };
}
