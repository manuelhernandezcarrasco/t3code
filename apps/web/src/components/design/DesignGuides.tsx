import type { DesignGuide } from "@t3tools/client-runtime/design-arrange";

const THICKNESS = "calc(1px * var(--design-scale))";

/** The lines that show what a moving design meets, and the distances between designs. */
export function DesignGuides(props: { readonly guides: ReadonlyArray<DesignGuide> }) {
  return props.guides.map(({ axis, at, from, to, distance }) => (
    <div
      key={`${axis} ${at} ${from} ${to} ${distance}`}
      className="pointer-events-none absolute z-1 flex items-center justify-center bg-destructive"
      style={
        axis === "x"
          ? { left: from, top: at, width: to - from, height: THICKNESS }
          : { left: at, top: from, width: THICKNESS, height: to - from }
      }
    >
      {distance ? (
        <span
          className="shrink-0 rounded-sm bg-destructive px-1 font-medium text-3xs text-white tabular-nums leading-4"
          style={{ transform: "scale(var(--design-scale))" }}
        >
          {Math.round(to - from)}
        </span>
      ) : null}
    </div>
  ));
}
