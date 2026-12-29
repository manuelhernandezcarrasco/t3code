import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type Design,
  type DesignCaptureInput,
  type DesignCreateInput,
  DESIGN_MAX_WIDTH,
  DESIGN_MIN_WIDTH,
  DesignError,
} from "@t3tools/contracts/design";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { removeAttachmentFiles, resolveAttachmentPathById } from "./attachmentStore.ts";
import * as ServerConfig from "./config.ts";
import * as DesignCanvas from "./designCanvas.ts";
import * as HtmlRender from "./htmlRender/HtmlRender.ts";
import * as ServerBrowser from "./preview/ServerBrowser.ts";

/** Pages the user adds, as opposed to the ones an agent draws. */
export class DesignPages extends Context.Service<
  DesignPages,
  {
    /** Adds an empty page, or a copy of another design. */
    readonly create: (input: DesignCreateInput) => Effect.Effect<Design, DesignError>;
    /** Adds the page a browser tab shows. */
    readonly capture: (
      input: DesignCaptureInput & { readonly group?: string | undefined },
    ) => Effect.Effect<Design, DesignError>;
  }
>()("t3/designPages") {}

/** The first screen of each device, so an empty page looks like one. */
const blankHeight = (width: number) => (width < 600 ? 844 : 900);
const blankPage = (width: number) =>
  `<!doctype html>\n<html><head><meta charset="utf-8"></head><body style="min-height:${blankHeight(width)}px"></body></html>`;

const TITLE_LENGTH = 200;

function captureTitle(page: { readonly title: string; readonly url: string }) {
  const { pathname } = new URL(page.url);
  // Apps often give every screen one title; the path tells them apart.
  const place = pathname === "/" ? "" : pathname;
  const title = [page.title.trim(), place].filter((part) => part !== "").join(" · ");
  return (title || page.url).slice(0, TITLE_LENGTH).trim();
}

const make = Effect.gen(function* () {
  const canvas = yield* DesignCanvas.DesignCanvasService;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const browser = yield* ServerBrowser.ServerBrowser;
  const fileSystem = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;

  const fail = (cause: { readonly message: string }) =>
    new DesignError({ message: cause.message, cause });

  // A deleted project's pages go when the next page needs room, as nothing can show them.
  const removeOrphans = canvas.forgetDeletedProjects.pipe(
    Effect.flatMap((attachmentIds) =>
      Effect.forEach(
        attachmentIds,
        (attachmentId) => {
          const path = resolveAttachmentPathById({
            attachmentsDir: config.attachmentsDir,
            attachmentId,
          });
          return path === null ? Effect.void : removeAttachmentFiles(fileSystem, path);
        },
        { discard: true },
      ),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("Could not remove the designs of a deleted project.", cause),
    ),
  );

  const add = Effect.fnUntraced(function* (
    input: {
      readonly projectId: ProjectId;
      readonly html: string;
      readonly title: string;
      readonly group?: string | undefined;
      readonly width: number;
      readonly height: number;
    } & Pick<Parameters<DesignCanvas.DesignCanvasService["Service"]["save"]>[0], "capture">,
  ) {
    yield* removeOrphans;
    const { html, ...page } = input;
    return yield* htmlRender
      .publishDesign(
        { html, owner: input.projectId, width: input.width, localImages: "ready" },
        ({ attachmentId, heights }) =>
          canvas.save({
            ...page,
            height: heights?.find(([width]) => width === input.width)?.[1] ?? input.height,
            attachmentId,
            drawnBy: null,
          }),
      )
      .pipe(Effect.mapError((error) => (error._tag === "DesignError" ? error : fail(error))));
  });

  const create = Effect.fn("DesignPages.create")(function* (input: DesignCreateInput) {
    const { copyOf, group, projectId, title, width } = input;
    if (copyOf === undefined) {
      return yield* add({
        projectId,
        title,
        group,
        width,
        html: blankPage(width),
        height: blankHeight(width),
      });
    }
    const { design } = yield* canvas.get(copyOf);
    const shown = design.revisions.find(({ revision }) => revision === design.revision);
    if (shown === undefined) {
      return yield* new DesignError({
        message: `The page of "${design.title}" is missing.`,
        designId: copyOf,
      });
    }
    const html = yield* htmlRender
      .readDesign(shown.attachmentId)
      .pipe(Effect.mapError((error) => fail(error)));
    return yield* add({
      projectId,
      title,
      group: group ?? design.group ?? undefined,
      width,
      html,
      height: shown.height,
    });
  });

  const capture = Effect.fn("DesignPages.capture")(function* (
    input: DesignCaptureInput & { readonly group?: string | undefined },
  ) {
    const page = yield* browser
      .capturePage({ threadId: input.threadId, tabId: input.tabId })
      .pipe(Effect.mapError((error) => fail(error)));
    return yield* add({
      projectId: input.projectId,
      title: input.title ?? captureTitle(page),
      group: input.group,
      width: Math.min(DESIGN_MAX_WIDTH, Math.max(DESIGN_MIN_WIDTH, page.width)),
      height: page.height,
      html: page.html,
      capture: { url: page.url, tokens: page.tokens },
    });
  });

  return DesignPages.of({ create, capture });
});

export const layer = Layer.effect(DesignPages, make);
