import { designRows } from "@t3tools/client-runtime/design-canvas";
import { useGT } from "gt-react";
import { useStore } from "zustand";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { Input } from "../ui/input";
import { type DesignDragStore, dragOffset } from "./designDragStore";
import type { PlacedDesign } from "./useDesignActions";

/** Each group's name over its designs, which follows them while they are dragged. */
export function DesignGroupNames(props: {
  readonly drag: DesignDragStore;
  readonly placed: ReadonlyArray<PlacedDesign>;
  readonly selection: ReadonlyArray<string>;
  readonly renaming: string | null;
  readonly onRename: (group: string, name: string | null) => void;
}) {
  const gt = useGT();
  const { onRename, placed, renaming } = props;
  const moving = useStore(props.drag, ({ moving }) => (moving?.copy ? null : moving));
  const boxes = placed.map((box) => {
    const by = dragOffset({ moving }, box.id);
    return by === null ? box : { ...box, x: box.x + by.x, y: box.y + by.y };
  });
  const selected = new Set(props.selection);
  return designRows(boxes).map((row) => (
    <div key={row.group} className="absolute size-0" style={{ left: row.x, top: row.y }}>
      <div
        className="absolute bottom-0 left-0 origin-bottom-left pb-7 group-data-far/canvas:pb-1"
        style={{ transform: "scale(var(--design-scale))" }}
      >
        {renaming === row.group ? (
          <span className="block w-48">
            <Input
              size="sm"
              autoFocus
              aria-label={gt`Group name`}
              defaultValue={row.group}
              maxLength={80}
              onFocus={(event) => event.currentTarget.select()}
              onPointerDown={(event) => event.stopPropagation()}
              onBlur={(event) => onRename(row.group, event.currentTarget.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") onRename(row.group, null);
              }}
            />
          </span>
        ) : (
          <span
            data-design-group={row.group}
            className={cn(
              "whitespace-nowrap font-semibold text-sm",
              row.ids.every((id) => selected.has(id)) ? "text-info-foreground" : "text-foreground",
            )}
            dir={textDirection(row.group)}
          >
            {row.group}
          </span>
        )}
      </div>
    </div>
  ));
}
