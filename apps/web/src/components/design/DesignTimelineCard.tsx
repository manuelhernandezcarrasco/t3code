import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { DESIGN_DEVICES } from "@t3tools/shared/design";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { useLocation } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { FrameIcon } from "lucide-react";

import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { useThreadWorkspace } from "~/state/entities";
import { textDirection } from "~/textDirection";

import { DesignPage } from "./DesignPage";
import { designViewportStore } from "./designViewportStore";

const PREVIEW_WIDTH = 256;
const PREVIEW_HEIGHT = 160;

const ignore = () => undefined;

/** A drawn design in the chat: its top, small, as a way to it on the canvas. */
export function DesignTimelineCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly designId: string;
  readonly htmlRender: HtmlRenderReference;
}) {
  const gt = useGT();
  const { attachmentId, title, designWidth: pageWidth = DESIGN_DEVICES.desktop } = props.htmlRender;
  const scale = PREVIEW_WIDTH / pageWidth;
  const projectId = useThreadWorkspace(props.threadRef)?.projectId;
  const onCanvas = useLocation({ select: ({ pathname }) => pathname === "/design" });
  const open = () => {
    if (projectId === undefined) return;
    designViewportStore(props.threadRef.environmentId, projectId).setState({
      reveal: [props.designId],
    });
    if (!onCanvas) {
      useRightPanelStore.getState().open(rightPanelHostRef(props.threadRef), "design");
    }
  };
  return (
    <div className="px-1">
      <button
        type="button"
        aria-label={gt`Show ${{ title }} on the design canvas`}
        className="group/design w-64 cursor-pointer overflow-hidden rounded-xl border bg-card text-start transition-colors hover:border-ring focus-visible:outline-2 focus-visible:outline-ring"
        onClick={open}
      >
        <span className="relative block h-40 overflow-hidden border-b bg-white" aria-hidden>
          <span
            className="absolute top-0 left-0 block origin-top-left"
            style={{
              width: pageWidth,
              height: PREVIEW_HEIGHT / scale,
              transform: `scale(${scale})`,
            }}
          >
            <DesignPage
              environmentId={props.threadRef.environmentId}
              attachmentId={attachmentId}
              title={title}
              interactive={false}
              onHeight={ignore}
              onEscape={ignore}
            />
          </span>
        </span>
        <span className="flex min-w-0 flex-col px-3 py-2">
          <span className="truncate font-medium text-sm" dir={textDirection(title)}>
            {title}
          </span>
          <span className="flex items-center gap-1.5 text-muted-foreground text-xs group-hover/design:text-foreground">
            <FrameIcon className="size-3" />
            <T>Show on canvas</T>
          </span>
        </span>
      </button>
    </div>
  );
}
