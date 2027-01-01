import type { Design } from "@t3tools/contracts/design";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isDrawnDesign, shownDesignRevision } from "@t3tools/client-runtime/design-canvas";
import { DESIGN_DEVICES, type DesignDevice } from "@t3tools/shared/design";
import { T, useGT } from "gt-react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MonitorIcon,
  SmartphoneIcon,
  TabletIcon,
} from "lucide-react";
import { useState } from "react";

import { observeResize } from "~/lib/observeResize";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { DesignPage } from "./DesignPage";

type PreviewSize = "own" | DesignDevice | "all";

const DEVICES = ["phone", "tablet", "desktop"] as const;
const GAP = 24;

/** Uses a design like a finished page, at one size or at every device's side by side. */
export function DesignPreview(props: {
  readonly environmentId: EnvironmentId;
  /** In the order to step through. */
  readonly designs: ReadonlyArray<Design>;
  /** Of every page, as a link can lead to any of them. */
  readonly everyDesign: ReadonlyArray<Design>;
  readonly startId: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [trail, setTrail] = useState<ReadonlyArray<string>>([props.startId]);
  const [size, setSize] = useState<PreviewSize>("own");
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const drawn = props.designs.filter(isDrawnDesign);
  const shown = props.everyDesign.find(({ id }) => id === trail.at(-1));
  const revision = shown === undefined ? undefined : shownDesignRevision(shown);
  const at = drawn.findIndex(({ id }) => id === shown?.id);
  const step = (by: 1 | -1) => {
    const next = drawn[(at + by + drawn.length) % drawn.length];
    if (next !== undefined) setTrail([next.id]);
  };
  const follow = (id: string) => {
    if (props.everyDesign.some((design) => design.id === id && isDrawnDesign(design))) {
      setTrail([...trail, id]);
    }
  };
  const widths =
    shown === undefined
      ? []
      : size === "all"
        ? DEVICES.map((device) => DESIGN_DEVICES[device])
        : [size === "own" ? shown.width : DESIGN_DEVICES[size]];
  const needed = widths.reduce((total, width) => total + width, 0) + GAP * (widths.length - 1);
  const scale = Math.min(1, room.width / Math.max(1, needed));
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="max-w-none" style={{ height: "calc(100dvh - 2rem)" }}>
        <div className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-3 pe-12">
          {trail.length > 1 ? (
            <Button
              aria-label={gt`Back`}
              size="icon-sm"
              variant="ghost"
              onClick={() => setTrail(trail.slice(0, -1))}
            >
              <ChevronLeftIcon />
            </Button>
          ) : null}
          <div className="min-w-0 flex-1 truncate text-sm" dir={textDirection(shown?.title ?? "")}>
            <DialogTitle render={<span />}>{shown?.title}</DialogTitle>
          </div>
          <ToggleGroup
            size="sm"
            aria-label={gt`Preview width`}
            value={[size]}
            onValueChange={([value]) => {
              if (value !== undefined) setSize(value as PreviewSize);
            }}
          >
            <ToggleGroupItem value="own" aria-label={gt`The design's own width`}>
              <span className="tabular-nums">{shown?.width}</span>
            </ToggleGroupItem>
            <ToggleGroupItem
              value="phone"
              aria-label={gt({ context: "a device to preview a page on" })`Phone`}
            >
              <SmartphoneIcon />
            </ToggleGroupItem>
            <ToggleGroupItem value="tablet" aria-label={gt`Tablet`}>
              <TabletIcon />
            </ToggleGroupItem>
            <ToggleGroupItem value="desktop" aria-label={gt`Desktop`}>
              <MonitorIcon />
            </ToggleGroupItem>
            <ToggleGroupItem value="all">
              <T context="every device at once">All</T>
            </ToggleGroupItem>
          </ToggleGroup>
          {drawn.length < 2 ? null : (
            <>
              <Button
                aria-label={gt`Previous design`}
                size="icon-sm"
                variant="ghost"
                onClick={() => step(-1)}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                aria-label={gt`Next design`}
                size="icon-sm"
                variant="ghost"
                onClick={() => step(1)}
              >
                <ChevronRightIcon />
              </Button>
            </>
          )}
        </div>
        <div
          ref={(element) =>
            element === null
              ? undefined
              : observeResize(element, () =>
                  setRoom((known) => {
                    const { clientWidth: width, clientHeight: height } = element;
                    return known.width === width && known.height === height
                      ? known
                      : { width, height };
                  }),
                )
          }
          className="flex min-h-0 flex-1 justify-center overflow-hidden rounded-b-2xl bg-muted/40"
        >
          {shown === undefined || revision === undefined || room.width === 0
            ? null
            : widths.map((width, index) => (
                <div
                  key={`${shown.id} ${width}`}
                  className="relative shrink-0 bg-white"
                  style={{
                    width: width * scale,
                    height: room.height,
                    marginInlineStart: index === 0 ? 0 : GAP * scale,
                  }}
                >
                  <div
                    className="absolute top-0 left-0 origin-top-left"
                    style={{ width, height: room.height / scale, transform: `scale(${scale})` }}
                  >
                    <DesignPage
                      environmentId={props.environmentId}
                      attachmentId={revision.attachmentId}
                      title={shown.title}
                      interactive
                      onEscape={props.onClose}
                      onOpenDesign={follow}
                    />
                  </div>
                </div>
              ))}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
