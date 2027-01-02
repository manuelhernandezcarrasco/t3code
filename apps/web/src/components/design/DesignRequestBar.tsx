import type { Design } from "@t3tools/contracts/design";
import { designDeviceOf, designName, isDrawnDesign } from "@t3tools/client-runtime/design-canvas";
import { DESIGN_DEVICES, type DesignDevice, type DesignElement } from "@t3tools/shared/design";
import { Plural, T, useGT, Var } from "gt-react";
import {
  ArrowUpIcon,
  CodeXmlIcon,
  EllipsisIcon,
  FrameIcon,
  HammerIcon,
  MonitorIcon,
  ShapesIcon,
  SmartphoneIcon,
  StarIcon,
  TabletIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { type MouseEvent, type ReactNode, type RefObject, useState } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Textarea } from "../ui/textarea";

const DEVICE_ICONS: Record<DesignDevice, LucideIcon> = {
  desktop: MonitorIcon,
  tablet: TabletIcon,
  phone: SmartphoneIcon,
};
const VARIATION_COUNTS = [2, 3, 4, 6];

function DeviceMenu(props: { readonly design: Design; readonly onWidth: (width: number) => void }) {
  const gt = useGT();
  const { width } = props.design;
  const Icon = DEVICE_ICONS[designDeviceOf(width) ?? "desktop"];
  const labels: Record<DesignDevice, string> = {
    desktop: gt`Desktop`,
    tablet: gt`Tablet`,
    phone: gt({ context: "a device to preview a page on" })`Phone`,
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="sm" variant="ghost" aria-label={gt`Page width, ${{ width }} pixels`} />
        }
      >
        <Icon />
        <span className="tabular-nums">{width}</span>
      </MenuTrigger>
      <MenuPopup align="start" side="top">
        <MenuRadioGroup
          value={designDeviceOf(width) ?? ""}
          onValueChange={(device: DesignDevice) => props.onWidth(DESIGN_DEVICES[device])}
        >
          {(Object.keys(DESIGN_DEVICES) as DesignDevice[]).map((device) => (
            <MenuRadioItem key={device} value={device} closeOnClick>
              {`${labels[device]} · ${DESIGN_DEVICES[device]}`}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** What to do with the selection: say it in words, or pick a common request. */
export function DesignRequestBar(props: {
  readonly designs: ReadonlyArray<Design>;
  readonly element: DesignElement | null;
  /** What the bar asks about when nothing is selected. */
  readonly pageName: string;
  /** Resolves false when the message did not go out, which gives its text back. */
  readonly onSend: (comment: string) => void | Promise<boolean>;
  readonly onVariations: (count: number, delegate: boolean, direction: string) => void;
  readonly onBuild: (note: string) => void;
  readonly onWidth: (width: number) => void;
  readonly onStar: (starred: boolean) => void;
  readonly onMore: (event: MouseEvent) => void;
  readonly onClose: () => void;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Picks the agent. With it the bar also asks about the whole page, when nothing is selected. */
  readonly askControls: ReactNode;
}) {
  const gt = useGT();
  const { designs, element } = props;
  const [text, setText] = useState("");
  const [delegate, setDelegate] = useState(false);
  const [first] = designs;
  const only = designs.length === 1 && first !== undefined ? first : null;
  const drawn = designs.filter(isDrawnDesign);
  const page = only !== null && isDrawnDesign(only) ? only : null;
  const starred = designs.every((design) => design.starred);
  const send = () => {
    const comment = text.trim();
    if (comment === "") return;
    setText("");
    void Promise.resolve(props.onSend(comment)).then((sent) => {
      if (sent === false) setText((current) => (current === "" ? comment : current));
    });
  };
  return (
    <div
      role="group"
      aria-label={gt`Ask about the selection`}
      className="surface-glass flex w-full max-w-xl flex-col gap-1.5 rounded-2xl border p-2 shadow-lg"
    >
      <div className="flex min-w-0 items-center gap-1.5 ps-1.5 text-xs">
        {first === undefined ? <FrameIcon className="size-3.5 shrink-0" /> : null}
        {element === null ? null : (
          <span className="inline-flex min-w-0 max-w-48 shrink-0 items-center gap-1 rounded-sm bg-info/10 px-1.5 py-0.5 text-info-foreground">
            <CodeXmlIcon className="size-3 shrink-0" />
            {element.text === "" ? (
              <span className="font-mono">{element.tag}</span>
            ) : (
              <span className="truncate" dir="auto">
                {element.text}
              </span>
            )}
          </span>
        )}
        <span
          className="min-w-0 flex-1 truncate font-medium"
          dir={
            first === undefined
              ? textDirection(props.pageName)
              : only === null
                ? undefined
                : textDirection(designName(only))
          }
        >
          {first === undefined ? (
            props.pageName
          ) : only === null && drawn.length < designs.length ? (
            <T>
              <Plural
                n={designs.length}
                one={
                  <>
                    <Var>{designs.length}</Var> item
                  </>
                }
              >
                <Var>{designs.length}</Var> items
              </Plural>
            </T>
          ) : only === null ? (
            <T>
              <Plural
                n={designs.length}
                one={
                  <>
                    <Var>{designs.length}</Var> design
                  </>
                }
              >
                <Var>{designs.length}</Var> designs
              </Plural>
            </T>
          ) : (
            designName(only)
          )}
        </span>
        {first === undefined ? null : (
          <>
            <Button
              aria-label={starred ? gt`Remove star` : gt`Star`}
              aria-pressed={starred}
              size="icon-xs"
              variant="ghost-muted"
              onClick={() => props.onStar(!starred)}
            >
              <StarIcon className={cn(starred && "fill-warning text-warning")} />
            </Button>
            <Button
              aria-label={gt`More actions`}
              aria-haspopup="menu"
              size="icon-xs"
              variant="ghost-muted"
              onClick={props.onMore}
            >
              <EllipsisIcon />
            </Button>
            <Button
              aria-label={gt`Clear selection`}
              size="icon-xs"
              variant="ghost-muted"
              onClick={props.onClose}
            >
              <XIcon />
            </Button>
          </>
        )}
      </div>
      <Textarea
        ref={props.inputRef}
        size="sm"
        rows={2}
        value={text}
        aria-label={gt`Message about the selection`}
        placeholder={
          first === undefined
            ? gt`Ask about the whole page, or select a screen or a part of one first`
            : drawn.length === 0
              ? gt`What should an agent make from this? A landing page in this style…`
              : element === null
                ? gt`What should change? Make it warmer, tighter, bolder…`
                : gt`What should change about this element?`
        }
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") props.onClose();
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      <div className="flex min-w-0 items-center gap-1">
        {page === null ? null : <DeviceMenu design={page} onWidth={props.onWidth} />}
        {page === null || element !== null ? null : (
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="ghost" />}>
              <ShapesIcon />
              <T>Variations</T>
            </MenuTrigger>
            <MenuPopup align="start" side="top">
              <MenuGroup>
                <MenuGroupLabel>
                  <T>Draw more like this</T>
                </MenuGroupLabel>
                {VARIATION_COUNTS.map((count) => (
                  <MenuItem
                    key={count}
                    onClick={() => {
                      props.onVariations(count, delegate, text);
                      setText("");
                    }}
                  >{gt`${{ count }} variations`}</MenuItem>
                ))}
              </MenuGroup>
              <MenuSeparator />
              <MenuCheckboxItem checked={delegate} onCheckedChange={setDelegate}>
                <T>A separate agent for each</T>
              </MenuCheckboxItem>
            </MenuPopup>
          </Menu>
        )}
        {element !== null || drawn.length === 0 ? null : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              props.onBuild(text);
              setText("");
            }}
          >
            <HammerIcon />
            <T context="verb, implements the selected design in the project">Build</T>
          </Button>
        )}
        <span className="flex-1" />
        {props.askControls}
        <Button
          aria-label={gt`Send`}
          size="icon-sm-pill"
          disabled={text.trim() === ""}
          onClick={send}
        >
          <ArrowUpIcon />
        </Button>
      </div>
    </div>
  );
}
