import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Design } from "@t3tools/contracts/design";
import { shownDesignRevision } from "@t3tools/client-runtime/design-canvas";
import type { DesignElement } from "@t3tools/shared/design";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { StarIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { Input } from "../ui/input";
import { DesignAgentIcon } from "./DesignAgents";
import { DesignFileView } from "./DesignFileView";
import { DesignPage } from "./DesignPage";
import type { DesignAgentView } from "./useDesignAgents";

/** Canvas chrome keeps its size on screen: `--design-scale` undoes the canvas's zoom. */
const outlineWidth = (pixels: number) => `calc(${pixels}px * var(--design-scale))`;

function ElementOutline(props: { readonly element: DesignElement; readonly picked: boolean }) {
  const { x, y, width, height } = props.element.rect;
  return (
    <div
      className={cn(
        "pointer-events-none absolute outline outline-info",
        props.picked && "bg-info/10",
      )}
      style={{ left: x, top: y, width, height, outlineWidth: outlineWidth(props.picked ? 2 : 1.5) }}
    >
      <span
        className="absolute bottom-full left-0 origin-bottom-left rounded-sm bg-info px-1 font-mono text-3xs text-white leading-4"
        style={{ transform: "scale(var(--design-scale))" }}
      >
        {props.element.tag}
      </span>
    </div>
  );
}

export function DesignFrame(props: {
  readonly environmentId: EnvironmentId;
  readonly design: Design;
  /** Where it shows now, with a move or resize in progress applied. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly live: boolean;
  readonly selected: boolean;
  readonly interactive: boolean;
  readonly hovered: DesignElement | null;
  readonly picked: DesignElement | null;
  readonly resizable: boolean;
  readonly renaming: boolean;
  readonly onRename: (design: Design, title: string | null) => void;
  readonly onHeight: (attachmentId: string, height: number) => void;
  readonly onEscape: () => void;
  readonly agents: ReadonlyArray<DesignAgentView>;
}) {
  const gt = useGT();
  const { design, selected, width } = props;
  const { file } = design;
  const working = props.agents.filter((agent) => agent.working);
  const revision = shownDesignRevision(design);
  const details = [
    ...(design.capturedFrom === null || design.revision > 1 ? [] : [gt`From your app`]),
    ...(design.revision > 1 ? [`v${design.revision}`] : []),
    ...(revision?.model ? [formatModelSlugName(revision.model)] : []),
  ].join(" · ");
  return (
    <div
      data-design-id={design.id}
      className="absolute"
      style={{ left: props.x, top: props.y, width, height: props.height }}
    >
      <div
        data-design-label
        className={cn(
          "absolute bottom-full left-0 flex h-6 origin-bottom-left items-center gap-1.5 text-xs",
          selected ? "text-info-foreground" : "text-muted-foreground",
          !props.renaming && "group-data-far/canvas:hidden",
        )}
        style={{
          width: `calc(${width}px / var(--design-scale))`,
          transform: "scale(var(--design-scale))",
        }}
      >
        {design.starred ? (
          <StarIcon
            aria-label={gt`Starred`}
            className="size-3 shrink-0 fill-warning text-warning"
          />
        ) : null}
        {props.renaming ? (
          <span className="w-48 max-w-full">
            <Input
              size="sm"
              autoFocus
              aria-label={gt`Design name`}
              defaultValue={design.title}
              maxLength={200}
              onFocus={(event) => event.currentTarget.select()}
              onPointerDown={(event) => event.stopPropagation()}
              onBlur={(event) => props.onRename(design, event.currentTarget.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") props.onRename(design, null);
              }}
            />
          </span>
        ) : (
          <span className="min-w-0 truncate font-medium" dir={textDirection(design.title)}>
            {design.title}
          </span>
        )}
        {details === "" ? null : (
          <span className="min-w-0 shrink-[100] truncate text-muted-foreground" dir="ltr">
            {details}
          </span>
        )}
      </div>
      <div
        className={cn(
          "relative size-full overflow-hidden outline",
          file === null && "bg-white shadow-lg",
          selected || working.length > 0
            ? "outline-info"
            : file === null
              ? "outline-border"
              : "outline-transparent",
          !selected && working.length > 0 && "outline-dashed",
        )}
        style={{ outlineWidth: outlineWidth(selected || working.length > 0 ? 2 : 1) }}
      >
        {!props.live || revision === undefined ? null : file !== null ? (
          <span
            className={cn("block size-full", !props.interactive && "pointer-events-none")}
            onPointerDown={(event) => {
              // The canvas would capture the pointer from the video's own controls.
              if (file.mimeType.startsWith("video/")) event.stopPropagation();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") props.onEscape();
            }}
          >
            <DesignFileView
              environmentId={props.environmentId}
              attachmentId={revision.attachmentId}
              file={file}
              interactive={props.interactive}
            />
          </span>
        ) : (
          <DesignPage
            environmentId={props.environmentId}
            attachmentId={revision.attachmentId}
            title={design.title}
            interactive={props.interactive}
            onHeight={props.onHeight}
            onEscape={props.onEscape}
          />
        )}
      </div>
      {working.length === 0 ? null : (
        <ul
          className="pointer-events-none absolute top-0 right-0 flex origin-top-right flex-col items-end gap-1 p-2"
          style={{
            maxWidth: `calc(${width}px / var(--design-scale))`,
            transform: "scale(var(--design-scale))",
          }}
        >
          {working.map((agent) => (
            <li
              key={agent.threadId}
              className="surface-glass flex w-max max-w-[min(100%,14rem)] items-center gap-1.5 rounded-full border px-2 py-1 text-xs shadow-sm"
            >
              <DesignAgentIcon agent={agent} />
              <span className="truncate" dir={textDirection(agent.title)}>
                {agent.title}
              </span>
            </li>
          ))}
        </ul>
      )}
      {props.hovered === null ? null : <ElementOutline element={props.hovered} picked={false} />}
      {props.picked === null ? null : <ElementOutline element={props.picked} picked />}
      {props.resizable ? (
        <div
          data-design-resize
          className="absolute top-0 left-full flex h-full cursor-ew-resize touch-none items-center justify-start"
          style={{ width: "calc(12px * var(--design-scale))" }}
        >
          <span
            className="h-10 w-1.5 shrink-0 origin-left translate-x-1/2 rounded-full bg-info"
            style={{ transform: "scale(var(--design-scale))" }}
          />
        </div>
      ) : null}
    </div>
  );
}
