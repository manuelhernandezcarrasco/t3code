import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Design } from "@t3tools/contracts/design";
import { designName, shownDesignRevision } from "@t3tools/client-runtime/design-canvas";
import { type DesignElement, designHeight } from "@t3tools/shared/design";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { LockIcon, StarIcon } from "lucide-react";
import { memo } from "react";
import { useStore } from "zustand";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { Input } from "../ui/input";
import { DesignAgentIcon } from "./DesignAgents";
import { type DesignDragStore, dragOffset } from "./designDragStore";
import { DesignFileView } from "./DesignFileView";
import { DesignNoteView } from "./DesignNoteView";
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

/** Memoized, so a change to one design does not draw the hundreds of others again. */
export const DesignFrame = memo(function DesignFrame(props: {
  readonly environmentId: EnvironmentId;
  readonly design: Design;
  /** Its place, which a drag moves it from. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly drag: DesignDragStore;
  readonly live: boolean;
  /** Changes to load the page again. */
  readonly reload: number;
  readonly selected: boolean;
  /** It leaves for where the user pastes it. */
  readonly cut: boolean;
  readonly interactive: boolean;
  readonly hovered: DesignElement | null;
  readonly picked: DesignElement | null;
  readonly resizable: boolean;
  readonly renaming: boolean;
  /** The user types on the page or the note itself. */
  readonly typing: boolean;
  readonly onNoteText: (design: Design, text: string) => void;
  readonly onShown: (id: string) => void;
  readonly onOpenDesign: (id: string) => void;
  readonly onRename: (design: Design, title: string | null) => void;
  readonly onHeight: (attachmentId: string, height: number) => void;
  readonly onEscape: () => void;
  readonly agents: ReadonlyArray<DesignAgentView>;
}) {
  const gt = useGT();
  const { design, drag, selected } = props;
  const { file, note } = design;
  const by = useStore(drag, (state) => dragOffset(state, design.id));
  const resized = useStore(drag, ({ resizing }) =>
    resizing?.id === design.id ? resizing.width : null,
  );
  const width = resized ?? props.width;
  // A picture keeps its shape; anything else stays as tall until it is measured again.
  const height =
    resized === null || file === null
      ? props.height
      : designHeight({ file, note, width, height: props.height });
  const name = designName(design);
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
      className={cn("absolute", props.cut && "opacity-50")}
      style={{
        left: props.x + (by?.x ?? 0),
        top: props.y + (by?.y ?? 0),
        width,
        height,
        zIndex: design.z,
      }}
    >
      <div
        data-design-label
        className={cn(
          "absolute bottom-full left-0 flex h-6 origin-bottom-left items-center gap-1.5 text-xs",
          selected ? "text-info-foreground" : "text-muted-foreground",
          !props.renaming && "group-data-far/canvas:hidden",
          note !== null && "invisible",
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
        {design.locked ? <LockIcon aria-label={gt`Locked`} className="size-3 shrink-0" /> : null}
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
          <span className="min-w-0 truncate font-medium" dir={textDirection(name)}>
            {name}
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
          note !== null && "shadow-md",
          selected || working.length > 0
            ? "outline-info"
            : file === null && note === null
              ? "outline-border"
              : "outline-transparent",
          !selected && working.length > 0 && "outline-dashed",
        )}
        style={{ outlineWidth: outlineWidth(selected || working.length > 0 ? 2 : 1) }}
      >
        {note !== null ? (
          <DesignNoteView
            note={note}
            editing={props.typing}
            onHeight={(height) => props.onHeight(design.id, height)}
            onText={(text) => props.onNoteText(design, text)}
            onLeave={props.onEscape}
          />
        ) : revision === undefined ? null : !props.live ? (
          <span
            aria-hidden
            className="flex size-full items-center justify-center bg-muted text-center text-muted-foreground"
            style={{ fontSize: Math.max(16, width / 16), padding: "1em" }}
          >
            <span className="line-clamp-3 font-medium leading-tight" dir={textDirection(name)}>
              {name}
            </span>
          </span>
        ) : file !== null ? (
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
            key={props.reload}
            environmentId={props.environmentId}
            attachmentId={revision.attachmentId}
            title={design.title}
            interactive={props.interactive || props.typing}
            hold={props.typing}
            onHeight={props.onHeight}
            onEscape={props.onEscape}
            onShown={() => props.onShown(design.id)}
            onOpenDesign={props.onOpenDesign}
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
      {props.hovered === null || props.typing ? null : (
        <ElementOutline element={props.hovered} picked={false} />
      )}
      {props.picked === null || props.typing ? null : (
        <ElementOutline element={props.picked} picked />
      )}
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
});
