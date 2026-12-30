import { useGT } from "gt-react";
import {
  HandIcon,
  ImagePlusIcon,
  LayoutGridIcon,
  MaximizeIcon,
  MessageCirclePlusIcon,
  MinusIcon,
  MousePointer2Icon,
  PanelsTopLeftIcon,
  PlayIcon,
  PlusIcon,
  SquarePlusIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactElement } from "react";
import { useStore } from "zustand";

import { Button } from "../ui/button";
import { Separator } from "../ui/separator";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import type { DesignViewportStore } from "./designViewportStore";

export type DesignTool = "select" | "hand" | "comment" | "interact";

const isDesignTool = (value: unknown): value is DesignTool =>
  value === "select" || value === "hand" || value === "comment" || value === "interact";

function Hint(props: {
  readonly label: string;
  readonly shortcut?: string;
  readonly trigger: ReactElement;
}) {
  return (
    <SharedTooltipTrigger
      render={props.trigger}
      side="top"
      label={props.shortcut === undefined ? props.label : `${props.label} (${props.shortcut})`}
    />
  );
}

export function DesignToolbar(props: {
  readonly viewport: DesignViewportStore;
  readonly tool: DesignTool;
  readonly canEdit: boolean;
  readonly onTool: (tool: DesignTool) => void;
  readonly onZoom: (factor: number) => void;
  readonly onActualSize: () => void;
  readonly onFit: () => void;
  readonly onTidy: () => void;
  readonly onNew: () => void;
  readonly onAddFiles: () => void;
  readonly onOpenWorkspace?: (() => void) | undefined;
}) {
  const gt = useGT();
  const percent = useStore(props.viewport, ({ zoom }) => Math.round(zoom * 100));
  const tools: ReadonlyArray<{
    readonly tool: DesignTool;
    readonly label: string;
    readonly shortcut: string;
    readonly icon: LucideIcon;
  }> = [
    { tool: "select", label: gt`Select and move`, shortcut: "V", icon: MousePointer2Icon },
    { tool: "hand", label: gt`Pan`, shortcut: "H", icon: HandIcon },
    ...(props.canEdit
      ? [
          {
            tool: "comment" as const,
            label: gt`Comment on an element`,
            shortcut: "C",
            icon: MessageCirclePlusIcon,
          },
        ]
      : []),
    { tool: "interact", label: gt`Use the pages`, shortcut: "P", icon: PlayIcon },
  ];
  return (
    <div className="surface-glass flex max-w-full items-center gap-1 rounded-xl border p-1 shadow-lg">
      <ToggleGroup
        variant="default"
        size="sm"
        aria-label={gt`Canvas tool`}
        value={[props.tool]}
        onValueChange={([value]) => {
          if (isDesignTool(value)) props.onTool(value);
        }}
      >
        {tools.map(({ tool, label, shortcut, icon: Icon }) => (
          <Hint
            key={tool}
            label={label}
            shortcut={shortcut}
            trigger={
              <ToggleGroupItem value={tool} aria-label={label}>
                <Icon />
              </ToggleGroupItem>
            }
          />
        ))}
      </ToggleGroup>
      <Separator orientation="vertical" className="my-1" />
      {props.canEdit ? (
        <>
          <Hint
            label={gt`New design`}
            shortcut="N"
            trigger={
              <Button
                aria-label={gt`New design`}
                size="icon-sm"
                variant="ghost"
                onClick={props.onNew}
              >
                <SquarePlusIcon />
              </Button>
            }
          />
          <Hint
            label={gt`Add images and files`}
            shortcut="I"
            trigger={
              <Button
                aria-label={gt`Add images and files`}
                size="icon-sm"
                variant="ghost"
                onClick={props.onAddFiles}
              >
                <ImagePlusIcon />
              </Button>
            }
          />
          <Hint
            label={gt`Tidy up`}
            trigger={
              <Button
                aria-label={gt`Tidy up`}
                size="icon-sm"
                variant="ghost"
                onClick={props.onTidy}
              >
                <LayoutGridIcon />
              </Button>
            }
          />
          <Separator orientation="vertical" className="my-1" />
        </>
      ) : null}
      <Hint
        label={gt`Zoom out`}
        shortcut="-"
        trigger={
          <Button
            aria-label={gt`Zoom out`}
            className="@max-md:hidden"
            size="icon-sm"
            variant="ghost"
            onClick={() => props.onZoom(1 / 1.25)}
          >
            <MinusIcon />
          </Button>
        }
      />
      <Hint
        label={gt`Actual size`}
        shortcut="0"
        trigger={
          <Button
            aria-label={gt`Actual size, now ${{ percent }}%`}
            size="sm"
            variant="ghost"
            onClick={props.onActualSize}
          >
            <span className="w-8 text-center tabular-nums">{percent}%</span>
          </Button>
        }
      />
      <Hint
        label={gt`Zoom in`}
        shortcut="+"
        trigger={
          <Button
            aria-label={gt`Zoom in`}
            className="@max-md:hidden"
            size="icon-sm"
            variant="ghost"
            onClick={() => props.onZoom(1.25)}
          >
            <PlusIcon />
          </Button>
        }
      />
      <Hint
        label={gt`Show everything`}
        shortcut="1"
        trigger={
          <Button
            aria-label={gt`Show everything`}
            size="icon-sm"
            variant="ghost"
            onClick={props.onFit}
          >
            <MaximizeIcon />
          </Button>
        }
      />
      {props.onOpenWorkspace === undefined ? null : (
        <Hint
          label={gt`Open in T3 Design`}
          trigger={
            <Button
              aria-label={gt`Open in T3 Design`}
              size="icon-sm"
              variant="ghost"
              onClick={props.onOpenWorkspace}
            >
              <PanelsTopLeftIcon />
            </Button>
          }
        />
      )}
    </div>
  );
}
