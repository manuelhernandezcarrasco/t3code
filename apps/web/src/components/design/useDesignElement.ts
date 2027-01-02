import type { Design, DesignElementChange } from "@t3tools/contracts/design";
import type { DesignElement, DesignQuestion } from "@t3tools/shared/design";
import { type RefObject, useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { askDesignPage } from "./designPageQuestions";
import type { DesignCanvasSource } from "./useDesignCanvas";

interface Point {
  readonly x: number;
  readonly y: number;
}

export interface PickedElement {
  readonly id: string;
  /** Stays the same while versions replace the page, so a change waiting for one finds it again. */
  readonly key: number;
  readonly element: DesignElement;
}

type DesignStyle = Readonly<Record<string, string | null>>;

/** Long enough to take a few steps of a value as one version, and one step to undo. */
const SAVE_STYLE_AFTER_MS = 600;
const SHOWN_TIMEOUT_MS = 2_000;
let nextKey = 0;
const newKey = () => ++nextKey;

/** The element of a page the user points at, and the changes they make to it by hand. */
export function useDesignElement(input: {
  readonly surfaceRef: RefObject<HTMLElement | null>;
  readonly source: Pick<DesignCanvasSource, "designs" | "edit">;
  readonly onTyped: () => void;
}) {
  const { surfaceRef, source } = input;
  const [picked, setPicked] = useState<PickedElement | null>(null);
  /** The same, for what comes back later from a page or the server. */
  const latest = useRef<PickedElement | null>(null);
  const pick = (next: PickedElement | null) => {
    latest.current = next;
    setPicked(next);
  };
  const [hovered, setHovered] = useState<PickedElement | null>(null);
  /** The design whose page the user is typing in. */
  const [typing, setTyping] = useState<string | null>(null);
  /** Counts up to load a page again, which drops a change that was not saved. */
  const [reloads, setReloads] = useState<Readonly<Record<string, number>>>({});
  const hover = useRef<{ busy: boolean; next: (() => void) | null }>({ busy: false, next: null });
  const saving = useRef(Promise.resolve());
  /** Waits for the page the last save made, as the next change starts from it. */
  const shown = useRef({ id: "", wait: Promise.resolve(), done: () => {} });
  /** The element as the last save left it, for a change that waits after the user let go of it. */
  const left = useRef<PickedElement | null>(null);
  /** Saved styles the page does not have yet, so trying the next one must bring them along. */
  const unseen = useRef<ReadonlyArray<{ readonly key: number; readonly style: DesignStyle }>>([]);
  /** What the last save made, until the canvas has it. */
  const saved = useRef<Design | null>(null);
  const styling = useRef<{
    readonly target: PickedElement;
    readonly style: DesignStyle;
    readonly timer: number;
  } | null>(null);

  const ask = (id: string, question: DesignQuestion, options?: { readonly newest: boolean }) => {
    // A version that loads sits behind the one that still shows, which comes first.
    const pages = surfaceRef.current?.querySelectorAll<HTMLIFrameElement>(
      `[data-design-id="${CSS.escape(id)}"] iframe`,
    );
    const frame = pages?.[options?.newest === true ? pages.length - 1 : 0];
    return frame ? askDesignPage(frame, question) : Promise.resolve(null);
  };
  const elementAt = async (id: string, at: Point): Promise<PickedElement | null> => {
    const answer = await ask(id, { type: "at", x: at.x, y: at.y });
    return answer?.element ? { id, key: newKey(), element: answer.element } : null;
  };
  const reload = (id: string) => setReloads((known) => ({ ...known, [id]: (known[id] ?? 0) + 1 }));

  const currentDesign = useStableCallback((id: string) => {
    const design = source.designs.find((one) => one.id === id);
    const made = saved.current;
    return made !== null &&
      made.id === id &&
      design !== undefined &&
      design.updatedAt < made.updatedAt
      ? made
      : design;
  });
  const now = (target: PickedElement) =>
    [latest.current, left.current].find((one) => one?.key === target.key) ?? target;
  /** Every style of an element that its page may not have yet. */
  const styleToTry = (key: number): DesignStyle => {
    const waiting = styling.current;
    return Object.assign(
      {},
      ...unseen.current.filter((one) => one.key === key).map(({ style }) => style),
      waiting?.target.key === key ? waiting.style : null,
    );
  };
  /** One after the other, as each one changes the version the last one made. */
  const save = (target: PickedElement, change: DesignElementChange) => {
    const run = async () => {
      await shown.current.wait;
      const { element, id } = now(target);
      const { path, siblings } = element;
      const index = path.at(-1) ?? 0;
      const by = { "move-up": -1, "move-down": 1, duplicate: 1 } as Readonly<
        Record<string, number>
      >;
      const to = index + (by[change.type] ?? 0);
      if (to < 0 || (to >= siblings && change.type !== "duplicate")) return;
      const design = currentDesign(id);
      if (design === undefined) return;
      const made = await source.edit(design, design.revision, {
        path,
        tag: element.tag,
        mark: element.mark,
        siblings,
        change,
      });
      if (made === null) return reload(id);
      saved.current = made;
      let done = () => {};
      const wait = new Promise<void>((resolve) => {
        done = resolve;
        window.setTimeout(resolve, SHOWN_TIMEOUT_MS);
      });
      shown.current = { id, wait, done };
      const after: PickedElement = {
        ...now(target),
        element: {
          ...now(target).element,
          path: [...path.slice(0, -1), to],
          siblings: siblings + (change.type === "duplicate" ? 1 : 0),
        },
      };
      left.current = after;
      if (latest.current?.key === target.key) pick(change.type === "delete" ? null : after);
    };
    saving.current = saving.current.then(run, run);
    return saving.current;
  };
  /** Saves styles that still wait for the next one. */
  const flush = () => {
    const waiting = styling.current;
    if (waiting === null) return saving.current;
    window.clearTimeout(waiting.timer);
    styling.current = null;
    const sent = { key: waiting.target.key, style: waiting.style };
    unseen.current = [...unseen.current, sent];
    const saved = save(waiting.target, { type: "style", style: waiting.style });
    void saved
      .then(() => shown.current.wait)
      .then(() => {
        unseen.current = unseen.current.filter((one) => one !== sent);
      });
    return saved;
  };
  const flushLater = useStableCallback(flush);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves a style that still waits for its timer when the canvas closes
  useEffect(() => () => void flushLater(), [flushLater]);

  const choose = (next: PickedElement | null) => {
    void flush();
    pick(next);
  };
  /** Shows at once in the page, and saves when the user pauses. */
  const setStyle = (style: DesignStyle) => {
    if (picked === null) return;
    const waiting = styling.current;
    if (waiting !== null) window.clearTimeout(waiting.timer);
    const target = waiting?.target ?? picked;
    const all = { ...waiting?.style, ...style };
    styling.current = {
      target,
      style: all,
      timer: window.setTimeout(() => void flushLater(), SAVE_STYLE_AFTER_MS),
    };
    void ask(target.id, {
      type: "try-style",
      path: now(target).element.path,
      style: styleToTry(target.key),
    }).then((answer) => {
      const { element } = answer ?? {};
      if (element && latest.current?.key === target.key) pick({ ...target, element });
    });
  };
  const change = (next: DesignElementChange) => {
    if (picked === null) return;
    void flush();
    void save(picked, next);
  };
  const pickPath = async (id: string, path: ReadonlyArray<number>) => {
    const answer = await ask(id, { type: "path", path });
    if (answer?.element) choose({ id, key: newKey(), element: answer.element });
  };
  /** Lets the user type right in the page. */
  const typeIn = async (target: PickedElement) => {
    const { textNode } = target.element;
    if (textNode === null) return;
    choose(target);
    // Typing starts on the page that stays, not on one that a version is about to replace.
    await saving.current;
    await shown.current.wait;
    if (latest.current?.key !== target.key) return;
    setTyping(target.id);
    const { path, textNode: fresh } = latest.current.element;
    // A save just before may have changed the words this one starts from.
    const was = fresh?.index === textNode.index ? fresh.text : textNode.text;
    const answer = await ask(target.id, { type: "edit-text", path, index: textNode.index });
    setTyping(null);
    input.onTyped();
    if (answer?.text == null) return;
    void save(target, {
      type: "text",
      index: textNode.index,
      was,
      text: answer.text,
    });
  };
  /** Also drops the answer still on its way from a page. */
  const clearHover = () => {
    hover.current = { busy: false, next: null };
    setHovered(null);
  };
  const hoverAt = (id: string, at: Point, isIdle: () => boolean) => {
    const look = () => {
      const asked = { busy: true, next: null };
      hover.current = asked;
      void elementAt(id, at).then((hit) => {
        if (hover.current !== asked) return;
        const { next } = hover.current;
        hover.current = { busy: false, next: null };
        if (next !== null) next();
        else if (isIdle()) setHovered(hit);
      });
    };
    if (hover.current.busy) hover.current.next = look;
    else look();
  };
  /** A page loaded, such as the version just saved: finds the element in it again. */
  const onShown = useStableCallback((id: string) => {
    const done = () => {
      if (shown.current.id === id) shown.current.done();
    };
    const target = latest.current;
    if (target?.id !== id) return done();
    const { path, tag } = target.element;
    const style = styleToTry(target.key);
    const question: DesignQuestion =
      Object.keys(style).length === 0 ? { type: "path", path } : { type: "try-style", path, style };
    void ask(id, question, { newest: true }).then((answer) => {
      if (latest.current?.key === target.key) {
        const element = answer?.element;
        pick(element?.tag === tag ? { ...target, element } : null);
      }
      done();
    });
  });

  return {
    picked,
    hovered,
    typing,
    reloads,
    choose,
    setStyle,
    change,
    pickPath,
    typeIn,
    elementAt,
    hoverAt,
    clearHover,
    onShown,
    flush,
    markup: async ({ id, element }: PickedElement) =>
      (await ask(id, { type: "markup", path: element.path }))?.text ?? element.html,
  };
}

export type DesignElementTools = ReturnType<typeof useDesignElement>;
