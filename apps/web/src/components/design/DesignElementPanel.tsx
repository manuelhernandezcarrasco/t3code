import type { Design, DesignTokens } from "@t3tools/contracts/design";
import { designName, isDrawnDesign } from "@t3tools/client-runtime/design-canvas";
import { designPageUrl } from "@t3tools/shared/design";
import { T, useGT } from "gt-react";
import {
  AlignCenterIcon,
  AlignJustifyIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CopyIcon,
  CornerDownRightIcon,
  ImageIcon,
  LinkIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";

import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { DesignHint } from "./DesignHint";
import { ColorField, PropertySection, ValueField } from "./DesignStyleField";
import type { DesignElementTools, PickedElement } from "./useDesignElement";

const SIDES = ["top", "right", "bottom", "left"] as const;
const WEIGHTS = ["300", "400", "500", "600", "700", "800", "900"];
const MAX_PARENTS = 3;
const TRIVIAL = /^(?:none|normal|auto|0px|static|row|start|flex-start|rgba\(0, 0, 0, 0\))$/;

const supports = (name: string) => (value: string) => CSS.supports(name, value);

/** What a developer needs from a picked element, without what every element has. */
function cssOf({ styles }: PickedElement["element"]) {
  return Object.entries(styles)
    .filter(([, value]) => value !== "" && !TRIVIAL.test(value))
    .map(([name, value]) => `${name}: ${value};`)
    .join("\n");
}

function StyleSelect(props: {
  readonly label: string;
  readonly value: string;
  readonly options: Readonly<Record<string, string>>;
  readonly onChange: (value: string) => void;
}) {
  const options = { [props.value]: props.value, ...props.options };
  return (
    <Select value={props.value} onValueChange={(value) => value !== null && props.onChange(value)}>
      <SelectTrigger size="sm" aria-label={props.label} className="min-w-0">
        <SelectValue>{(value: string) => options[value] ?? value}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {Object.entries(options).map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Changes the picked element by hand, as its own version of the design. */
export function DesignElementPanel(props: {
  readonly target: PickedElement;
  readonly tools: DesignElementTools;
  readonly canEdit: boolean;
  /** Of every page, to take pictures from and link to. */
  readonly designs: ReadonlyArray<Design>;
  readonly system: DesignTokens | null;
}) {
  const gt = useGT();
  const { canEdit, designs, system, target, tools } = props;
  const { element, id } = target;
  const { styles, tag, textNode } = element;
  const set = (name: string) => (value: string | null) => tools.setStyle({ [name]: value });
  const field = (
    name: string,
    label: string,
    mark: ReactNode,
    options?: { readonly unit?: "" | "px"; readonly step?: number },
  ) => (
    <ValueField
      label={label}
      mark={mark}
      value={styles[name] ?? ""}
      accepts={supports(name)}
      onChange={set(name)}
      {...options}
    />
  );
  const sideLabels = {
    top: gt`Top`,
    right: gt`Right`,
    bottom: gt`Bottom`,
    left: gt`Left`,
  };
  const sides = (name: "padding" | "margin") => (
    <div className="grid grid-cols-4 gap-1">
      {SIDES.map((side) => (
        <ValueField
          key={side}
          label={`${name === "padding" ? gt`Space inside` : gt`Space outside`}, ${sideLabels[side]}`}
          mark={null}
          value={styles[`${name}-${side}`] ?? ""}
          accepts={supports(`${name}-${side}`)}
          onChange={set(`${name}-${side}`)}
        />
      ))}
    </div>
  );
  const isFlex = styles.display?.includes("flex") === true;
  const isGrid = styles.display?.includes("grid") === true;
  const parents = element.parents.map((name, index) => ({
    name,
    path: element.path.slice(0, index),
  }));
  const pictures = designs.filter(
    ({ file }) => file !== null && file.width !== null && file.mimeType.startsWith("image/"),
  );
  const screens = designs.filter((design) => isDrawnDesign(design) && design.id !== id);
  const families = [...new Set((system?.type ?? []).map(({ family }) => family))];
  const shadows = Object.fromEntries([
    ["none", gt({ context: "no shadow" })`None`],
    ["0 1px 2px rgb(0 0 0 / 0.08)", gt({ context: "shadow size" })`Small`],
    ["0 4px 12px rgb(0 0 0 / 0.12)", gt({ context: "shadow size" })`Medium`],
    ["0 16px 40px rgb(0 0 0 / 0.18)", gt({ context: "shadow size" })`Large`],
    ...(system?.shadows ?? []).map(({ value }, index) => [
      value,
      gt`From your app ${{ number: index + 1 }}`,
    ]),
  ]) as Record<string, string>;
  const placement = {
    "flex-start": gt`Start`,
    center: gt`Center`,
    "flex-end": gt`End`,
  };
  const action = (label: string, icon: ReactNode, onClick: () => void, disabled = false) => (
    <DesignHint
      side="bottom"
      label={label}
      trigger={
        <Button
          aria-label={label}
          size="icon-xs"
          variant="ghost-muted"
          disabled={disabled}
          onClick={onClick}
        >
          {icon}
        </Button>
      }
    />
  );
  const place = element.path.at(-1) ?? 0;
  const isBody = element.path.length === 0;

  return (
    <>
      <div className="flex flex-col gap-1 px-2.5 py-2">
        <nav
          aria-label={gt`What this is in`}
          className="flex min-w-0 flex-wrap items-center gap-0.5 font-mono text-2xs"
          dir="ltr"
        >
          {parents.slice(-MAX_PARENTS).map(({ name, path }) => (
            <span key={path.join(".")} className="flex min-w-0 max-w-24 items-center gap-0.5">
              <button
                type="button"
                className="min-w-0 cursor-pointer truncate rounded-sm px-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => void tools.pickPath(id, path)}
              >
                {name}
              </button>
              <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" />
            </span>
          ))}
          <span className="font-semibold">{tag}</span>
        </nav>
        <div className="flex items-center gap-0.5">
          {canEdit && !isBody ? (
            <>
              {action(
                gt`Move before the previous one`,
                <ArrowUpIcon />,
                () => tools.change({ type: "move-up" }),
                place === 0,
              )}
              {action(
                gt`Move after the next one`,
                <ArrowDownIcon />,
                () => tools.change({ type: "move-down" }),
                place >= element.siblings - 1,
              )}
              {action(gt`Duplicate`, <CopyIcon />, () => tools.change({ type: "duplicate" }))}
              {action(gt`Delete`, <Trash2Icon />, () => tools.change({ type: "delete" }))}
            </>
          ) : null}
          {element.children === 0
            ? null
            : action(
                gt`Pick the first one inside`,
                <CornerDownRightIcon />,
                () => void tools.pickPath(id, [...element.path, 0]),
              )}
          <span className="flex-1" />
          <Menu>
            <MenuTrigger render={<Button size="xs" variant="ghost" />}>
              <T context="verb">Copy</T>
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => void writeTextToClipboard(cssOf(element))}>
                <T>Copy CSS</T>
              </MenuItem>
              <MenuItem
                onClick={() => void tools.markup(target).then((html) => writeTextToClipboard(html))}
              >
                <T>Copy HTML</T>
              </MenuItem>
              <MenuItem onClick={() => void writeTextToClipboard(element.selector)}>
                <T>Copy selector</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>
      {!canEdit ? null : (
        <>
          {textNode === null ? null : (
            <PropertySection
              title={<T>Text</T>}
              actions={action(
                gt`Type on the page`,
                <PencilIcon />,
                () => void tools.typeIn(target),
              )}
            >
              <DraftInput
                key={`${element.path.join(".")} ${textNode.index}`}
                size="sm"
                aria-label={gt`Text`}
                value={textNode.text.trim()}
                onCommit={(text) =>
                  tools.change({ type: "text", index: textNode.index, was: textNode.text, text })
                }
              />
            </PropertySection>
          )}
          {tag !== "img" || pictures.length === 0 ? null : (
            <PropertySection title={<T>Picture</T>}>
              <Menu>
                <MenuTrigger render={<Button size="sm" variant="outline" />}>
                  <ImageIcon />
                  <T>Use one from the canvas</T>
                </MenuTrigger>
                <MenuPopup align="end">
                  {pictures.map((picture) => (
                    <MenuItem
                      key={picture.id}
                      onClick={() =>
                        tools.change({
                          type: "attribute",
                          name: "src",
                          value: designPageUrl(picture.id),
                        })
                      }
                    >
                      {picture.title}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            </PropertySection>
          )}
          {tag !== "a" || screens.length === 0 ? null : (
            <PropertySection title={<T context="a hyperlink">Link</T>}>
              <Menu>
                <MenuTrigger render={<Button size="sm" variant="outline" />}>
                  <LinkIcon />
                  <T>Open another screen</T>
                </MenuTrigger>
                <MenuPopup align="end">
                  {screens.map((screen) => (
                    <MenuItem
                      key={screen.id}
                      onClick={() =>
                        tools.change({
                          type: "attribute",
                          name: "href",
                          value: designPageUrl(screen.id),
                        })
                      }
                    >
                      {designName(screen)}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            </PropertySection>
          )}
          <PropertySection title={<T context="typography">Type</T>}>
            <ColorField
              label={gt`Text color`}
              value={styles.color ?? ""}
              system={system}
              onChange={set("color")}
            />
            <ValueField
              label={gt`Font`}
              mark={null}
              value={styles["font-family"] ?? ""}
              unit=""
              lazy
              accepts={supports("font-family")}
              onChange={set("font-family")}
            />
            {families.length === 0 ? null : (
              <div className="flex flex-wrap gap-1">
                {families.slice(0, 4).map((family) => (
                  <Button
                    key={family}
                    size="xs"
                    variant="outline"
                    onClick={() => tools.setStyle({ "font-family": `"${family}", sans-serif` })}
                  >
                    {family}
                  </Button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              {field("font-size", gt`Size`, "Aa")}
              <StyleSelect
                label={gt`Weight`}
                value={styles["font-weight"] ?? "400"}
                options={Object.fromEntries(WEIGHTS.map((weight) => [weight, weight]))}
                onChange={set("font-weight")}
              />
              {field("line-height", gt`Line height`, "↕")}
              {field("letter-spacing", gt`Letter spacing`, "↔", { step: 0.1 })}
            </div>
            <ToggleGroup
              aria-label={gt`Text alignment`}
              value={[styles["text-align"] === "start" ? "left" : (styles["text-align"] ?? "left")]}
              onValueChange={([value]) => {
                if (typeof value === "string") tools.setStyle({ "text-align": value });
              }}
            >
              <ToggleGroupItem value="left" aria-label={gt`Align left`}>
                <AlignLeftIcon />
              </ToggleGroupItem>
              <ToggleGroupItem value="center" aria-label={gt`Align center`}>
                <AlignCenterIcon />
              </ToggleGroupItem>
              <ToggleGroupItem value="right" aria-label={gt`Align right`}>
                <AlignRightIcon />
              </ToggleGroupItem>
              <ToggleGroupItem value="justify" aria-label={gt`Justify`}>
                <AlignJustifyIcon />
              </ToggleGroupItem>
            </ToggleGroup>
          </PropertySection>
          {isFlex || isGrid ? (
            <PropertySection title={<T>Layout</T>}>
              <div className="grid grid-cols-2 gap-1.5">
                {isFlex ? (
                  <StyleSelect
                    label={gt`Direction`}
                    value={styles["flex-direction"] ?? "row"}
                    options={{ row: gt`In a row`, column: gt`In a column` }}
                    onChange={set("flex-direction")}
                  />
                ) : null}
                {field("gap", gt`Gap`, "⇹")}
                <StyleSelect
                  label={gt`Placement along the layout`}
                  value={styles["justify-content"] ?? "normal"}
                  options={{ ...placement, "space-between": gt`Spread out` }}
                  onChange={set("justify-content")}
                />
                <StyleSelect
                  label={gt`Placement across the layout`}
                  value={styles["align-items"] ?? "normal"}
                  options={{ ...placement, stretch: gt`Stretch` }}
                  onChange={set("align-items")}
                />
              </div>
            </PropertySection>
          ) : null}
          <PropertySection title={<T>Size and spacing</T>}>
            <div className="grid grid-cols-2 gap-1.5">
              {field("width", gt`Width`, "W")}
              {field("height", gt`Height`, "H")}
            </div>
            <p className="text-muted-foreground text-xs">
              <T>Inside: top, right, bottom, left</T>
            </p>
            {sides("padding")}
            <p className="text-muted-foreground text-xs">
              <T>Outside: top, right, bottom, left</T>
            </p>
            {sides("margin")}
          </PropertySection>
          <PropertySection title={<T>Look</T>}>
            <ColorField
              label={gt`Background`}
              value={styles["background-color"] ?? ""}
              system={system}
              onChange={set("background-color")}
            />
            <div className="grid grid-cols-2 gap-1.5">
              {field("border-radius", gt`Corners`, "◜")}
              {field("opacity", gt`Opacity`, "◐", { unit: "", step: 0.05 })}
              <ValueField
                label={gt`Border width`}
                mark="▢"
                value={
                  styles["border-top-style"] === "none" ? "0px" : (styles["border-top-width"] ?? "")
                }
                accepts={supports("border-width")}
                onChange={(width) =>
                  tools.setStyle({
                    "border-width": width,
                    "border-style": width === null ? null : "solid",
                  })
                }
              />
              <StyleSelect
                label={gt`Shadow`}
                value={styles["box-shadow"] ?? "none"}
                options={shadows}
                onChange={set("box-shadow")}
              />
            </div>
            {styles["border-top-style"] === "none" ||
            styles["border-top-width"] === "0px" ? null : (
              <ColorField
                label={gt`Border color`}
                value={styles["border-top-color"] ?? ""}
                system={system}
                onChange={set("border-color")}
              />
            )}
          </PropertySection>
        </>
      )}
    </>
  );
}
