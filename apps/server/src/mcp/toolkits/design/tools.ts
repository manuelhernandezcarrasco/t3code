import { CanvasPageId, DesignId } from "@t3tools/contracts/baseSchemas";
import {
  CanvasPage,
  CanvasPageChanges,
  CanvasPageName,
  Design,
  DesignAgent,
  DesignChanges,
  DesignCopyInput,
  DesignGroup,
  DesignNote,
  DesignTitle,
  DesignTokens,
  DesignWidth,
} from "@t3tools/contracts/design";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { DESIGN_DEVICES, DESIGN_PUT_TOOL_NAME } from "@t3tools/shared/design";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as DesignCanvas from "../../../designCanvas.ts";
import * as DesignPages from "../../../designPages.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PreviewManager from "../../../preview/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** What an agent can pass as `html`, and so also the most it is given back that way. */
export const DESIGN_MAX_HTML_LENGTH = 512_000;

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    DesignCanvas.DesignCanvasService,
    HtmlRender.HtmlRender,
    DesignPages.DesignPages,
  ],
};

const pageName = CanvasPageName.annotate({
  description:
    "Canvas page, by name or id; a new name adds one. Default: where you were asked or last drew.",
});

/** A design as agents see it: where it sits and what shows, not every saved page. */
const DesignSummary = Schema.Struct({
  ...Design.mapFields(({ revisions: _revisions, ...fields }) => fields).fields,
  height: Schema.Int,
  savedRevisions: Schema.Array(Schema.Int),
});

// Like html_render, this changes only the caller's thread, so read-only sandboxes and plan mode may
// use it: designing before building is the point.
const DesignPutTool = Tool.make(DESIGN_PUT_TOOL_NAME, {
  ...shared,
  description: [
    "Draw a UI design on the project's design canvas, which the user and other agents share. Call it once per screen or option.",
    "A `path` to an image or any other non-HTML file puts that file on the canvas instead.",
    "Without `id`, adds a design. With `id`, saves a new revision in place; a comment on page `t3-design:<id>` is about that design. Revise only designs you were asked about or drew; others may belong to another agent.",
    "Give options for the same screen one `group`, and make them differ in layout, type and mood, not only color.",
    "The page is a full HTML document with inline CSS that sets its own background, fonts and colors, and real copy instead of placeholders. When design_list returns a `system`, use its colors, type and shapes; else match the project's own UI. Local images as absolute paths are inlined in full-access threads; other relative paths do not load. Show a picture, logo or font that is on the canvas with the URL `t3-design:<id>`.",
    "Lay it out fluidly, as the user can resize the frame. The frame is as tall as the page: vh and its variants are rejected, so size heroes and phone screens in px.",
    "Do not describe the design in your reply; the user sees it.",
  ].join(" "),
  parameters: Schema.Struct({
    id: Schema.optionalKey(DesignId.annotate({ description: "Revise this design." })),
    title: DesignTitle.annotate({
      description: "Short name, such as `Pricing, editorial`. With `id` the design keeps its own.",
    }),
    group: Schema.optionalKey(
      DesignGroup.annotate({ description: "Row on the page, such as `Pricing page`." }),
    ),
    page: Schema.optionalKey(pageName),
    width: Schema.optionalKey(
      DesignWidth.annotate({
        description: `CSS pixels: ${DESIGN_DEVICES.desktop} desktop (default), ${DESIGN_DEVICES.tablet} tablet, ${DESIGN_DEVICES.phone} phone.`,
      }),
    ),
    path: Schema.optionalKey(
      Schema.String.annotate({ description: "Absolute path to the file, or pass html." }),
    ),
    html: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(DESIGN_MAX_HTML_LENGTH))),
  }),
  success: Schema.Struct({
    design: DesignSummary,
    /** Unset for a file, which shows only on the canvas. */
    htmlRender: Schema.optionalKey(
      Schema.Struct({
        attachmentId: Schema.String,
        designId: Schema.String,
        designWidth: Schema.Int,
        title: Schema.String,
        height: Schema.Number,
        heights: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
      }),
    ),
  }),
})
  .annotate(Tool.Title, "Draw a design")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const DesignListTool = Tool.make("design_list", {
  ...shared,
  description:
    "List the project canvas's `pages`, the designs on them (`capturedFrom` marks screens saved from the running app, `file` marks references, logos and other files the user added, `note` is a sticky note to follow), the design `system` those screens use, and which threads work on which designs.",
  parameters: Schema.Struct({
    pageId: Schema.optionalKey(
      CanvasPageId.annotate({ description: "Only the designs of this page." }),
    ),
  }),
  success: Schema.Struct({
    pages: Schema.Array(CanvasPage),
    designs: Schema.Array(DesignSummary),
    agents: Schema.Array(DesignAgent),
    system: Schema.NullOr(DesignTokens),
  }),
})
  .annotate(Tool.Title, "List designs")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const DesignCaptureTool = Tool.make("design_capture", {
  ...shared,
  dependencies: [...shared.dependencies, PreviewManager.PreviewManager],
  description:
    "Save the page your preview browser shows to the design canvas, as an editable copy with its real styles. Open the running app with preview_open first, at the width to save.",
  parameters: Schema.Struct({
    title: DesignTitle,
    group: Schema.optionalKey(DesignGroup),
    page: Schema.optionalKey(pageName),
    tabId: Schema.optionalKey(
      Schema.String.annotate({ description: "Default: the tab used last." }),
    ),
  }),
  success: Schema.Struct({ design: DesignSummary }),
})
  .annotate(Tool.Title, "Save a screen as a design")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DesignReadTool = Tool.make("design_read", {
  ...shared,
  description:
    "Look at a design from any thread: a screenshot plus its page, as `path` in full-access threads and `html` otherwise. Use it to check your own drawing, before revising one, and before building one. `path` is a copy you can edit and pass to design_put. A file comes as it is: a picture to look at, or its text.",
  parameters: Schema.Struct({
    id: DesignId,
    revision: Schema.optionalKey(Schema.Int.annotate({ description: "Default: the one shown." })),
  }),
  success: Schema.Struct({
    design: DesignSummary,
    path: Schema.optionalKey(Schema.String),
    html: Schema.optionalKey(Schema.String),
    htmlError: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
    consoleMessages: Schema.optionalKey(Schema.Array(Schema.Unknown)),
    /** Why there is no screenshot, such as a headless browser that is not installed. */
    screenshotError: Schema.optionalKey(Schema.String),
    screenshot: Schema.optionalKey(
      Schema.Struct({
        mimeType: Schema.String,
        data: Schema.String,
        width: Schema.Int,
        height: Schema.Int,
      }),
    ),
  }),
  failureMode: "error",
})
  .annotate(Tool.Title, "Read a design")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const DesignUpdateTool = Tool.make("design_update", {
  ...shared,
  description:
    "Arrange the project's canvas without redrawing: move, resize, rename, regroup, star, stack, show an older revision, delete or restore designs, copy them to a page, add sticky notes, and rename, reorder, delete or restore pages. Delete only when the user asks; `locked` designs stay where they are.",
  parameters: Schema.Struct({
    changes: Schema.optionalKey(DesignChanges),
    copy: Schema.optionalKey(
      Schema.Struct({ ids: DesignCopyInput.fields.ids, pageId: CanvasPageId }),
    ),
    notes: Schema.optionalKey(
      Schema.Array(Schema.Struct({ ...DesignNote.fields, pageId: CanvasPageId })).check(
        Schema.isMaxLength(20),
      ),
    ),
    pages: Schema.optionalKey(CanvasPageChanges),
  }),
  success: Schema.Struct({ pages: Schema.Array(CanvasPage), designs: Schema.Array(DesignSummary) }),
})
  .annotate(Tool.Title, "Arrange designs")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DesignToolkit = Toolkit.make(
  DesignPutTool,
  DesignCaptureTool,
  DesignListTool,
  DesignUpdateTool,
);
export const DesignReadToolkit = Toolkit.make(DesignReadTool);
