import type { Design, DesignCanvas, DesignError } from "@t3tools/contracts/design";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { DESIGN_DEVICES } from "@t3tools/shared/design";
import * as Effect from "effect/Effect";

import * as DesignCanvasModule from "../../../designCanvas.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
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
const summaries = (canvas: DesignCanvas) => ({ designs: canvas.designs.map(summary) });

const callerThreadId = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) => McpInvocationContext.requireThreadScope(scope, "This tool")),
  Effect.map(({ thread }) => thread.threadId),
);

export const layer = McpToolAccess.toLayer(DesignToolkit, {
  design_put: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvasModule.DesignCanvasService;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const { caller } = yield* loadCaller();
      const canvas = yield* designs.ownerOf(yield* callerThreadId).pipe(Effect.mapError(toFailure));
      const previous =
        input.id === undefined
          ? undefined
          : yield* designs.get(input.id).pipe(Effect.mapError(toFailure));
      if (previous !== undefined && previous.canvas !== canvas) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Design ${input.id} is on another thread's canvas. Read it with design_read, then draw your version here without an id.`,
        });
      }
      const width = input.width ?? previous?.design.width ?? DESIGN_DEVICES.desktop;
      const source = yield* pageSource(input);
      return yield* htmlRender
        .publishDesign({ ...source, threadId: canvas, width }, ({ attachmentId, heights }) => {
          const height = heights?.find(([measured]) => measured === width)?.[1];
          return designs
            .save({
              canvas,
              id: input.id,
              title: input.title,
              group: input.group,
              width,
              height: height ?? UNMEASURED_HEIGHT,
              attachmentId,
              model: caller?.modelSelection.model ?? null,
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
      return summaries(yield* designs.list(yield* callerThreadId).pipe(Effect.mapError(toFailure)));
    }),
  ),
  design_update: McpToolAccess.actsAsCaller(({ changes }) =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvasModule.DesignCanvasService;
      const threadId = yield* callerThreadId;
      return summaries(
        yield* designs
          .update(threadId, changes)
          .pipe(Effect.andThen(designs.list(threadId)), Effect.mapError(toFailure)),
      );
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
