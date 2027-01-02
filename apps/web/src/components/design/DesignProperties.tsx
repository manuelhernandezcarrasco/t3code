import type { DesignAlignment } from "@t3tools/client-runtime/design-arrange";
import { isDrawnDesign } from "@t3tools/client-runtime/design-canvas";
import {
  type Design,
  DESIGN_FILE_MIN_WIDTH,
  DESIGN_MAX_WIDTH,
  DESIGN_MIN_WIDTH,
  DESIGN_NOTE_COLORS,
} from "@t3tools/contracts/design";
import { formatModelSlugName } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignHorizontalSpaceAroundIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  AlignVerticalSpaceAroundIcon,
  BringToFrontIcon,
  ColumnsIcon,
  CopyIcon,
  ImageDownIcon,
  LockIcon,
  LockOpenIcon,
  MaximizeIcon,
  SendToBackIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatShortTimestamp } from "~/timestampFormat";

import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { DesignHint } from "./DesignHint";
import { NOTE_PAPER } from "./DesignNoteView";
import { PropertySection, ValueField } from "./DesignStyleField";
import type { DesignActions, PlacedDesign } from "./useDesignActions";

const LISTED_VERSIONS = 8;
const isWhole = (value: string) => /^-?\d+(?:\.\d+)?(?:px)?$/.test(value);

/** Where the selection sits, how it lines up, and its versions. */
export function DesignProperties(props: {
  readonly chosen: ReadonlyArray<PlacedDesign>;
  readonly actions: DesignActions;
  readonly canEdit: boolean;
  readonly onPreview: () => void;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { actions, canEdit, chosen } = props;
  const [first] = chosen;
  if (first === undefined) return null;
  const only = chosen.length === 1 ? first.design : null;
  const drawn = chosen.every(({ design }) => isDrawnDesign(design));
  const locked = chosen.every(({ design }) => design.locked);
  const note = only?.note ?? null;
  const shared = <T extends string | number | null>(read: (design: Design) => T): T | "" =>
    chosen.every(({ design }) => read(design) === read(first.design)) ? read(first.design) : "";
  const setNumber = (key: "x" | "y" | "width") => (value: string | null) => {
    if (value === null) return;
    const number = Math.round(parseFloat(value));
    actions.change(
      actions.movable.map(({ design }) => ({
        id: design.id,
        [key]:
          key === "width"
            ? Math.min(
                DESIGN_MAX_WIDTH,
                Math.max(isDrawnDesign(design) ? DESIGN_MIN_WIDTH : DESIGN_FILE_MIN_WIDTH, number),
              )
            : number,
      })),
    );
  };
  const number = (key: "x" | "y" | "width", label: string, mark: string) => (
    <ValueField
      label={label}
      mark={mark}
      value={String(shared((design) => design[key]))}
      placeholder="–"
      unit=""
      lazy
      accepts={isWhole}
      onChange={setNumber(key)}
    />
  );
  const button = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    options?: { readonly pressed?: boolean; readonly disabled?: boolean },
  ) => (
    <DesignHint
      key={label}
      side="bottom"
      label={label}
      trigger={
        <Button
          aria-label={label}
          aria-pressed={options?.pressed}
          size="icon-xs"
          variant="ghost-muted"
          disabled={options?.disabled}
          onClick={onClick}
        >
          {icon}
        </Button>
      }
    />
  );
  const alignments: ReadonlyArray<readonly [DesignAlignment, string, ReactNode]> = [
    ["left", gt`Align left edges`, <AlignStartVerticalIcon key="left" />],
    ["center", gt`Align centers, left to right`, <AlignCenterVerticalIcon key="center" />],
    ["right", gt`Align right edges`, <AlignEndVerticalIcon key="right" />],
    ["top", gt`Align top edges`, <AlignStartHorizontalIcon key="top" />],
    ["middle", gt`Align centers, top to bottom`, <AlignCenterHorizontalIcon key="middle" />],
    ["bottom", gt`Align bottom edges`, <AlignEndHorizontalIcon key="bottom" />],
  ];
  return (
    <>
      {canEdit ? (
        <PropertySection
          title={<T>Position</T>}
          actions={
            <span className="flex">
              {button(gt`Bring to front`, <BringToFrontIcon />, () => actions.order("front"))}
              {button(gt`Send to back`, <SendToBackIcon />, () => actions.order("back"))}
              {button(
                locked ? gt`Unlock` : gt`Lock in place`,
                locked ? <LockIcon /> : <LockOpenIcon />,
                () => actions.lock(!locked),
                { pressed: locked },
              )}
            </span>
          }
        >
          <div className="grid grid-cols-3 gap-1">
            {number("x", gt`Left`, "X")}
            {number("y", gt`Top`, "Y")}
            {number("width", gt`Width`, "W")}
          </div>
          {chosen.length < 2 ? null : (
            <div className="flex flex-wrap">
              {alignments.map(([alignment, label, icon]) =>
                button(label, icon, () => actions.align(alignment)),
              )}
              {button(
                gt`Same space between, left to right`,
                <AlignHorizontalSpaceAroundIcon />,
                () => actions.distribute("x"),
                { disabled: chosen.length < 3 },
              )}
              {button(
                gt`Same space between, top to bottom`,
                <AlignVerticalSpaceAroundIcon />,
                () => actions.distribute("y"),
                { disabled: chosen.length < 3 },
              )}
            </div>
          )}
          <DraftInput
            size="sm"
            aria-label={gt({ context: "designs that belong together" })`Group`}
            placeholder={gt({ context: "designs that belong together" })`Group`}
            maxLength={80}
            value={shared(({ group }) => group) ?? ""}
            onCommit={(name) => {
              const group = name.trim() || null;
              actions.change(chosen.map(({ design }) => ({ id: design.id, group })));
            }}
          />
        </PropertySection>
      ) : null}
      {note === null || only === null || !canEdit ? null : (
        <PropertySection title={<T>Paper</T>}>
          <div className="flex gap-1.5">
            {DESIGN_NOTE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={
                  {
                    yellow: gt`Yellow`,
                    blue: gt`Blue`,
                    green: gt`Green`,
                    pink: gt`Pink`,
                    gray: gt`Gray`,
                  }[color]
                }
                aria-pressed={note.color === color}
                className={cn(
                  "size-6 cursor-pointer rounded-md border aria-pressed:outline-2 aria-pressed:outline-info focus-visible:outline-2 focus-visible:outline-ring",
                  NOTE_PAPER[color],
                )}
                onClick={() => actions.change([{ id: only.id, note: { ...note, color } }])}
              />
            ))}
          </div>
        </PropertySection>
      )}
      {!drawn ? null : (
        <PropertySection title={<T>Show and share</T>}>
          <div className="grid grid-cols-2 gap-1.5">
            <Button size="xs" variant="outline" onClick={props.onPreview}>
              <MaximizeIcon />
              <T>Preview</T>
            </Button>
            {only === null ? null : (
              <Button size="xs" variant="outline" onClick={() => actions.copyPicture(only)}>
                <CopyIcon />
                <T context="copies a PNG picture">Copy PNG</T>
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              onClick={() => actions.downloadPictures(chosen.map(({ design }) => design))}
            >
              <ImageDownIcon />
              <T context="downloads a PNG picture">Save PNG</T>
            </Button>
          </div>
        </PropertySection>
      )}
      {only === null || only.revisions.length < 2 ? null : (
        <PropertySection title={<T>Versions</T>}>
          <ul className="-mx-1 flex flex-col">
            {only.revisions.slice(0, LISTED_VERSIONS).map((saved) => {
              const shown = saved.revision === only.revision;
              return (
                <li key={saved.revision} className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-current={shown}
                    disabled={!canEdit}
                    className={cn(
                      "flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-start text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
                      shown && "bg-accent font-medium",
                    )}
                    onClick={() => {
                      if (!shown) actions.change([{ id: only.id, revision: saved.revision }]);
                    }}
                  >
                    <span className="tabular-nums">{`v${saved.revision}`}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground" dir="auto">
                      {saved.threadId !== null
                        ? saved.model === null
                          ? gt`Agent`
                          : formatModelSlugName(saved.model)
                        : saved.revision > 1
                          ? gt`Edited by hand`
                          : gt`Original`}
                    </span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatShortTimestamp(saved.createdAt, timestampFormat)}
                    </span>
                  </button>
                  {canEdit && !shown
                    ? button(
                        gt`Put this version beside it`,
                        <ColumnsIcon />,
                        () => void actions.copyOnto([only], { revision: saved.revision }),
                      )
                    : null}
                </li>
              );
            })}
          </ul>
        </PropertySection>
      )}
    </>
  );
}
