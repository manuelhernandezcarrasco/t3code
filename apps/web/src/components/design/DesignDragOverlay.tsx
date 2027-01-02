import type { DesignGuide } from "@t3tools/client-runtime/design-arrange";
import { useStore } from "zustand";

import { DesignGuides } from "./DesignGuides";
import type { DesignDragStore } from "./designDragStore";
import type { PlacedDesign } from "./useDesignActions";

/** What a drag draws over the designs: where copies land, what it lines up with, the marquee. */
export function DesignDragOverlay(props: {
  readonly drag: DesignDragStore;
  readonly placed: ReadonlyArray<PlacedDesign>;
  /** Shown while nothing is dragged. */
  readonly distances: ReadonlyArray<DesignGuide>;
}) {
  const { moving, resizing, guides, marquee } = useStore(props.drag);
  return (
    <>
      {moving?.copy === true
        ? props.placed
            .filter(({ id }) => moving.ids.has(id))
            .map(({ id, x, y, width, height }) => (
              <div
                key={id}
                className="pointer-events-none absolute bg-info/10 outline outline-info"
                style={{
                  left: x + moving.by.x,
                  top: y + moving.by.y,
                  width,
                  height,
                  outlineWidth: "calc(2px * var(--design-scale))",
                }}
              />
            ))
        : null}
      <DesignGuides guides={moving === null && resizing === null ? props.distances : guides} />
      {marquee === null ? null : (
        <div
          className="pointer-events-none absolute bg-info/10 outline outline-info"
          style={{
            outlineWidth: "var(--design-scale)",
            left: marquee.x,
            top: marquee.y,
            width: marquee.width,
            height: marquee.height,
          }}
        />
      )}
    </>
  );
}
