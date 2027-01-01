import { DESIGN_DEVICES } from "@t3tools/shared/design";

interface Point {
  readonly x: number;
  readonly y: number;
}

export interface DesignBounds extends Point {
  readonly width: number;
  readonly height: number;
}

type Axis = "x" | "y";

/** A line the canvas shows while something moves: what it lines up with, or how far it is. */
export interface DesignGuide {
  /** The direction the line runs in. */
  readonly axis: Axis;
  /** Where it is on the other axis. */
  readonly at: number;
  readonly from: number;
  readonly to: number;
  /** Shows the length of the line, as it measures a distance. */
  readonly distance: boolean;
}

const sizeOf = { x: "width", y: "height" } as const;
const other = { x: "y", y: "x" } as const;
const start = (box: DesignBounds, axis: Axis) => box[axis];
const size = (box: DesignBounds, axis: Axis) => box[sizeOf[axis]];
const end = (box: DesignBounds, axis: Axis) => box[axis] + size(box, axis);
const center = (box: DesignBounds, axis: Axis) => box[axis] + size(box, axis) / 2;
const edges = (box: DesignBounds, axis: Axis) => [
  start(box, axis),
  center(box, axis),
  end(box, axis),
];
/** Whether they share a row, for `x`, or a column. */
const sideBySide = (a: DesignBounds, b: DesignBounds, axis: Axis) =>
  start(a, other[axis]) < end(b, other[axis]) && end(a, other[axis]) > start(b, other[axis]);
/** The middle of the part that both share. */
const between = (a: DesignBounds, b: DesignBounds, axis: Axis) =>
  (Math.max(start(a, axis), start(b, axis)) + Math.min(end(a, axis), end(b, axis))) / 2;

export function designBounds(boxes: ReadonlyArray<DesignBounds>): DesignBounds {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => end(box, "x"))) - x,
    height: Math.max(...boxes.map((box) => end(box, "y"))) - y,
  };
}

/** Its nearest neighbors on each side along an axis. */
function neighbors(box: DesignBounds, others: ReadonlyArray<DesignBounds>, axis: Axis) {
  const beside = others.filter((one) => sideBySide(box, one, axis));
  return {
    before: beside
      .filter((one) => center(one, axis) < center(box, axis) && end(one, axis) <= end(box, axis))
      .reduce<DesignBounds | null>(
        (near, one) => (near === null || end(one, axis) > end(near, axis) ? one : near),
        null,
      ),
    after: beside
      .filter((one) => center(one, axis) > center(box, axis) && end(one, axis) >= end(box, axis))
      .reduce<DesignBounds | null>(
        (near, one) => (near === null || start(one, axis) < start(near, axis) ? one : near),
        null,
      ),
  };
}

/** Starts for the box that leave the same gap as its neighbors have, or the same on both sides. */
function evenStarts(box: DesignBounds, others: ReadonlyArray<DesignBounds>, axis: Axis) {
  const { before, after } = neighbors(box, others, axis);
  const length = size(box, axis);
  const starts: number[] = [];
  if (before !== null && after !== null) {
    starts.push((end(before, axis) + start(after, axis) - length) / 2);
  }
  if (before !== null) {
    const next = neighbors(before, others, axis).before;
    if (next !== null) starts.push(end(before, axis) + start(before, axis) - end(next, axis));
  }
  if (after !== null) {
    const next = neighbors(after, others, axis).after;
    if (next !== null) {
      starts.push(start(after, axis) - (start(next, axis) - end(after, axis)) - length);
    }
  }
  return starts;
}

const closest = (offsets: ReadonlyArray<number>, reach: number) =>
  offsets.reduce<number | null>(
    (best, offset) =>
      Math.abs(offset) <= reach && (best === null || Math.abs(offset) < Math.abs(best))
        ? offset
        : best,
    null,
  );

/** The distance to a neighbor, drawn through the middle of what they share. */
function distanceGuide(a: DesignBounds, b: DesignBounds, axis: Axis): DesignGuide | null {
  const [first, second] = start(a, axis) <= start(b, axis) ? [a, b] : [b, a];
  const from = end(first, axis);
  const to = start(second, axis);
  return to <= from ? null : { axis, at: between(a, b, other[axis]), from, to, distance: true };
}

function guidesFor(
  box: DesignBounds,
  others: ReadonlyArray<DesignBounds>,
  axis: Axis,
): ReadonlyArray<DesignGuide> {
  const across = other[axis];
  const guides = new Map<number, DesignGuide>();
  for (const one of others) {
    for (const at of edges(one, axis)) {
      if (!edges(box, axis).some((edge) => Math.abs(edge - at) < 1)) continue;
      const known = guides.get(at);
      guides.set(at, {
        axis: across,
        at,
        from: Math.min(start(box, across), start(one, across), known?.from ?? Infinity),
        to: Math.max(end(box, across), end(one, across), known?.to ?? -Infinity),
        distance: false,
      });
    }
  }
  const even = evenStarts(box, others, axis).some((at) => Math.abs(at - start(box, axis)) < 1);
  if (!even) return [...guides.values()];
  const { before, after } = neighbors(box, others, axis);
  const chain = [
    before && neighbors(before, others, axis).before,
    before,
    box,
    after,
    after && neighbors(after, others, axis).after,
  ];
  const gaps = chain.slice(1).flatMap((next, index) => {
    const last = chain[index];
    return last && next ? (distanceGuide(last, next, axis) ?? []) : [];
  });
  const own = gaps.filter(({ from, to }) => from === end(box, axis) || to === start(box, axis));
  return [
    ...guides.values(),
    ...gaps.filter((gap) =>
      own.some(({ from, to }) => Math.abs(to - from - (gap.to - gap.from)) < 2),
    ),
  ];
}

/** Pulls a moving box onto the edges, centers and gaps around it, and says what it met. */
export function snapDesigns(
  box: DesignBounds,
  others: ReadonlyArray<DesignBounds>,
  reach: number,
): Point & { readonly guides: ReadonlyArray<DesignGuide> } {
  const shift = (axis: Axis) =>
    closest(
      [
        ...others.flatMap((one) =>
          edges(one, axis).flatMap((at) => edges(box, axis).map((edge) => at - edge)),
        ),
        ...evenStarts(box, others, axis).map((at) => at - start(box, axis)),
      ],
      reach,
    );
  const x = shift("x");
  const y = shift("y");
  const snapped = { ...box, x: Math.round(box.x + (x ?? 0)), y: Math.round(box.y + (y ?? 0)) };
  return {
    x: snapped.x - box.x,
    y: snapped.y - box.y,
    guides: [
      ...(x === null ? [] : guidesFor(snapped, others, "x")),
      ...(y === null ? [] : guidesFor(snapped, others, "y")),
    ],
  };
}

/** Pulls a width onto a device's, or onto the edges other designs have. */
export function snapDesignWidth(
  box: DesignBounds,
  others: ReadonlyArray<DesignBounds>,
  reach: number,
): { readonly width: number; readonly guides: ReadonlyArray<DesignGuide> } {
  const widths = [
    ...Object.values(DESIGN_DEVICES),
    ...others.flatMap((one) => [one.width, start(one, "x") - box.x, end(one, "x") - box.x]),
  ];
  const offset = closest(
    widths.map((width) => width - box.width),
    reach,
  );
  const width = Math.round(box.width + (offset ?? 0));
  const edge = box.x + width;
  return {
    width,
    guides:
      offset === null
        ? []
        : guidesFor({ ...box, x: edge, width: 0 }, others, "x").filter(({ distance }) => !distance),
  };
}

/** How far two boxes are apart, or the insets when one is inside the other. */
export function measureDesigns(a: DesignBounds, b: DesignBounds): ReadonlyArray<DesignGuide> {
  return (["x", "y"] as const).flatMap((axis) => {
    const across = other[axis];
    const at = sideBySide(a, b, axis) ? between(a, b, across) : center(a, across);
    const apart = distanceGuide(
      { ...a, [across]: at, [sizeOf[across]]: 0 },
      {
        ...b,
        [across]: at,
        [sizeOf[across]]: 0,
      },
      axis,
    );
    if (apart !== null) return [{ ...apart, at }];
    return [
      [start(a, axis), start(b, axis)],
      [end(a, axis), end(b, axis)],
    ].flatMap(([one = 0, two = 0]) =>
      Math.abs(one - two) < 1
        ? []
        : [{ axis, at, from: Math.min(one, two), to: Math.max(one, two), distance: true }],
    );
  });
}

export type DesignAlignment = "left" | "center" | "right" | "top" | "middle" | "bottom";

export function alignDesigns<T extends DesignBounds>(
  boxes: ReadonlyArray<T>,
  alignment: DesignAlignment,
): ReadonlyArray<{ readonly box: T } & Point> {
  const all = designBounds(boxes);
  return boxes.map((box) => {
    const { x, y } = box;
    switch (alignment) {
      case "left":
        return { box, x: all.x, y };
      case "center":
        return { box, x: Math.round(center(all, "x") - box.width / 2), y };
      case "right":
        return { box, x: end(all, "x") - box.width, y };
      case "top":
        return { box, x, y: all.y };
      case "middle":
        return { box, x, y: Math.round(center(all, "y") - box.height / 2) };
      case "bottom":
        return { box, x, y: end(all, "y") - box.height };
    }
  });
}

/** The same gap between all of them, with the outer two where they are. */
export function distributeDesigns<T extends DesignBounds>(
  boxes: ReadonlyArray<T>,
  axis: Axis,
): ReadonlyArray<{ readonly box: T } & Point> {
  const sorted = [...boxes].sort((a, b) => center(a, axis) - center(b, axis));
  const all = designBounds(boxes);
  const used = sorted.reduce((total, box) => total + size(box, axis), 0);
  const gap = (size(all, axis) - used) / Math.max(1, sorted.length - 1);
  let next = start(all, axis);
  return sorted.map((box) => {
    const at = Math.round(next);
    next += size(box, axis) + gap;
    return { box, x: box.x, y: box.y, [axis]: at };
  });
}
