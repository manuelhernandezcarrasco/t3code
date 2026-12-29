import { DesignId } from "@t3tools/contracts/baseSchemas";
import {
  Design,
  DESIGN_MAX_CHANGES,
  DesignChange,
  DesignGroup,
  DesignTitle,
  DesignWidth,
} from "@t3tools/contracts/design";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { DESIGN_DEVICES, DESIGN_PUT_TOOL_NAME } from "@t3tools/shared/design";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as DesignCanvas from "../../../designCanvas.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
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
  ],
};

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
    "Draw a UI design on this thread's design canvas, where the user compares designs side by side before anything is built. Call it once per screen or option.",
    "Without `id`, adds a design. With `id`, saves a new revision in place; a comment on page `t3-design:<id>` is about that design.",
    "Give options for the same screen one `group`, and make them differ in layout, type and mood, not only color.",
    "The page is a full HTML document with inline CSS that sets its own background, fonts and colors, and real copy instead of placeholders. When the project has a UI, match its tokens and components. Local images as absolute paths are inlined in full-access threads; other relative paths do not load.",
    "Lay it out fluidly, as the user can resize the frame. The frame is as tall as the page: vh and its variants are rejected, so size heroes and phone screens in px.",
    "Do not describe the design in your reply; the user sees it.",
  ].join(" "),
  parameters: Schema.Struct({
    id: Schema.optionalKey(DesignId.annotate({ description: "Revise this design." })),
    title: DesignTitle.annotate({ description: "Short name, such as `Pricing, editorial`." }),
    group: Schema.optionalKey(
      DesignGroup.annotate({ description: "Row on the canvas, such as `Pricing page`." }),
    ),
    width: Schema.optionalKey(
      DesignWidth.annotate({
        description: `CSS pixels: ${DESIGN_DEVICES.desktop} desktop (default), ${DESIGN_DEVICES.tablet} tablet, ${DESIGN_DEVICES.phone} phone.`,
      }),
    ),
    path: Schema.optionalKey(
      Schema.String.annotate({ description: "Absolute path to the .html file, or pass html." }),
    ),
    html: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(DESIGN_MAX_HTML_LENGTH))),
  }),
  success: Schema.Struct({
    design: DesignSummary,
    htmlRender: Schema.Struct({
      attachmentId: Schema.String,
      designId: Schema.String,
      designWidth: Schema.Int,
      title: Schema.String,
      height: Schema.Number,
      heights: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
    }),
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
    "List the designs on this thread's canvas, with ids, groups, positions and which ones the user starred.",
  success: Schema.Struct({ designs: Schema.Array(DesignSummary) }),
})
  .annotate(Tool.Title, "List designs")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DesignReadTool = Tool.make("design_read", {
  ...shared,
  description:
    "Look at a design from any thread: a screenshot plus its page, as `path` in full-access threads and `html` otherwise. Use it to check your own drawing, before revising one, and before building one. `path` is a copy you can edit and pass to design_put.",
  parameters: Schema.Struct({
    id: DesignId,
    revision: Schema.optionalKey(Schema.Int.annotate({ description: "Default: the one shown." })),
  }),
  success: Schema.Struct({
    design: DesignSummary,
    path: Schema.optionalKey(Schema.String),
    html: Schema.optionalKey(Schema.String),
    htmlError: Schema.optionalKey(Schema.String),
    consoleMessages: Schema.optionalKey(Schema.Array(Schema.Unknown)),
    /** Why there is no screenshot, such as a headless browser that is not installed. */
    screenshotError: Schema.optionalKey(Schema.String),
    screenshot: Schema.optionalKey(
      Schema.Struct({
        mimeType: Schema.Literal("image/png"),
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
    "Arrange this thread's canvas without redrawing: move, resize, rename, regroup, star, show an older revision, delete or restore designs. Delete only when the user asks.",
  parameters: Schema.Struct({
    changes: Schema.Array(DesignChange).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(DESIGN_MAX_CHANGES),
    ),
  }),
  success: Schema.Struct({ designs: Schema.Array(DesignSummary) }),
})
  .annotate(Tool.Title, "Arrange designs")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const DesignToolkit = Toolkit.make(DesignPutTool, DesignListTool, DesignUpdateTool);
export const DesignReadToolkit = Toolkit.make(DesignReadTool);
