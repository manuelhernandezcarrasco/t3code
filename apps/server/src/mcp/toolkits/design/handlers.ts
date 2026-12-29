import type { Design, DesignError } from "@t3tools/contracts/design";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { DESIGN_DEVICES } from "@t3tools/shared/design";
import * as Effect from "effect/Effect";

import * as DesignCanvasModule from "../../../designCanvas.ts";
import * as DesignPages from "../../../designPages.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as PreviewManager from "../../../preview/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { pageSource, toFailure as toPageFailure } from "../html/handlers.ts";
import { DESIGN_MAX_HTML_LENGTH, DesignReadToolkit, DesignToolkit } from "./tools.ts";

/** What a frame starts at when no headless browser is there to measure the page. */
const UNMEASURED_HEIGHT = 900;

const toFailure = (error: DesignError) =>
  new OrchestratorMcpFailure({
    code: error.cause === undefined ? "invalid_request" : "orchestration_error",
    message: error.message,
  });

const summary = ({ revisions, ...design }: Design) => ({
  ...design,
  height:
    revisions.find((saved) => saved.revision === design.revision)?.height ?? UNMEASURED_HEIGHT,
  savedRevisions: revisions.map((saved) => saved.revision),
});

const callerThreadId = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) => McpInvocationContext.requireThreadScope(scope, "This tool")),
  Effect.map(({ thread }) => thread.threadId),
);

const callerProject = Effect.gen(function* () {
  const designs = yield* DesignCanvasModule.DesignCanvasService;
  return yield* designs.projectOf(yield* callerThreadId).pipe(Effect.mapError(toFailure));
});

export const layer = McpToolAccess.toLayer(DesignToolkit, {
  design_put: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvasModule.DesignCanvasService;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const { caller } = yield* loadCaller();
      const threadId = yield* callerThreadId;
      const projectId = yield* callerProject;
      const previous =
        input.id === undefined
          ? undefined
          : yield* designs.get(input.id).pipe(Effect.mapError(toFailure));
      if (previous !== undefined && previous.projectId !== projectId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Design ${input.id} is on another project's canvas. Read it with design_read, then draw your version here without an id.`,
        });
      }
      const width = input.width ?? previous?.design.width ?? DESIGN_DEVICES.desktop;
      const source = yield* pageSource(input);
      return yield* htmlRender
        .publishDesign({ ...source, owner: projectId, width }, ({ attachmentId, heights }) => {
          const height = heights?.find(([measured]) => measured === width)?.[1];
          return designs
            .save({
              projectId,
              id: input.id,
              title: input.title,
              group: input.group,
              width,
              height: height ?? UNMEASURED_HEIGHT,
              attachmentId,
              drawnBy: { threadId, model: caller?.modelSelection.model ?? null },
            })
            .pipe(
              Effect.map((design) => ({
                design: summary(design),
                htmlRender: {
                  attachmentId,
                  designId: design.id,
                  designWidth: design.width,
                  title: design.title,
                  height: height ?? UNMEASURED_HEIGHT,
                  ...(heights === undefined ? {} : { heights }),
                },
              })),
            );
        })
        .pipe(
          Effect.mapError((error) =>
            error._tag === "DesignError" ? toFailure(error) : toPageFailure(error),
          ),
        );
    }),
  ),
  design_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvasModule.DesignCanvasService;
      const canvas = yield* designs.list(yield* callerProject).pipe(Effect.mapError(toFailure));
      return {
        designs: canvas.designs.map(summary),
        agents: canvas.agents,
        system: canvas.system,
      };
    }),
  ),
  design_capture: McpToolAccess.actsAsCaller(({ title, group, tabId }) =>
    Effect.gen(function* () {
      const pages = yield* DesignPages.DesignPages;
      const previews = yield* PreviewManager.PreviewManager;
      const threadId = yield* callerThreadId;
      const projectId = yield* callerProject;
      const { sessions } = yield* previews.list({ threadId });
      const tab = tabId ?? sessions.findLast(({ runtime }) => runtime === "server")?.tabId;
      if (tab === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "No page is open. Open the running app with preview_open first.",
        });
      }
      const design = yield* pages
        .capture({ projectId, threadId, tabId: tab, title, group })
        .pipe(Effect.mapError(toFailure));
      return { design: summary(design) };
    }),
  ),
  design_update: McpToolAccess.actsAsCaller(({ changes }) =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvasModule.DesignCanvasService;
      const projectId = yield* callerProject;
      const canvas = yield* designs
        .update(projectId, changes)
        .pipe(Effect.andThen(designs.list(projectId)), Effect.mapError(toFailure));
      return { designs: canvas.designs.map(summary) };
    }),
  ),
});

export const layerRead = McpToolAccess.toLayer(DesignReadToolkit, {
  design_read: McpToolAccess.readsAsCaller(({ id, revision }) =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvasModule.DesignCanvasService;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const { limits } = yield* loadCaller();
      const { design } = yield* designs.get(id).pipe(Effect.mapError(toFailure));
      const shown = design.revisions.find(
        (saved) => saved.revision === (revision ?? design.revision),
      );
      if (shown === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Design ${id} lists revisions ${design.revisions.map((saved) => saved.revision).join(", ")}.`,
        });
      }
      const { page, picture } = yield* htmlRender
        .openDesign({
          attachmentId: shown.attachmentId,
          width: design.width,
          asFile: limits.runtimeMode === "full-access",
        })
        .pipe(Effect.mapError(toPageFailure));
      return {
        design: summary(design),
        ...("html" in page && page.html.length > DESIGN_MAX_HTML_LENGTH
          ? { htmlError: "The page is too large to return with its images. Use the screenshot." }
          : page),
        ...("error" in picture
          ? { screenshotError: picture.error }
          : {
              ...(picture.consoleMessages.length === 0
                ? {}
                : { consoleMessages: picture.consoleMessages }),
              screenshot: {
                mimeType: "image/png" as const,
                data: picture.png,
                width: picture.width,
                height: picture.capturedHeight,
              },
            }),
      };
    }),
  ),
});
