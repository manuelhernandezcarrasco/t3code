import type { DesignTokens } from "@t3tools/contracts/design";
import { themeColorToHex } from "@t3tools/shared/themeColors";
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { hexToHsv, hsvToHex } from "~/lib/color";

import { Button } from "../ui/button";
import { ColorHueSlider, ColorSaturationValuePlane } from "../ui/color-picker";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { DesignHint } from "./DesignHint";

export function PropertySection(props: {
  readonly title: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1.5 border-t px-2.5 py-2.5 first:border-t-0">
      <div className="flex min-h-5 items-center justify-between">
        <h3 className="font-medium text-muted-foreground text-xs">{props.title}</h3>
        {props.actions}
      </div>
      {props.children}
    </section>
  );
}

const PIXELS = /^-?[\d.]+(?:e-?\d+)?px$/;
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;
const round = (value: number) => Math.round(value * 100) / 100;

/** A computed value the way a designer writes it: pixels without the unit. */
const shownValue = (value: string) =>
  PIXELS.test(value) ? String(round(parseFloat(value))) : value;

/** One value to type or step through with the arrow keys. */
export function ValueField(props: {
  readonly label: string;
  /** A letter or an icon in the field that stands for the label. */
  readonly mark: ReactNode;
  readonly value: string;
  /** Added to a plain number. */
  readonly unit?: "px" | "";
  readonly step?: number;
  readonly placeholder?: string;
  /** Whether a typed value means something. */
  readonly accepts: (value: string) => boolean;
  /** Null when the user empties the field. */
  readonly onChange: (value: string | null) => void;
  /** Waits for Enter or for leaving the field, instead of following each key. */
  readonly lazy?: boolean;
}) {
  const { accepts, lazy, onChange, step = 1, unit = "px" } = props;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? shownValue(props.value);
  const valueOf = (text: string) => {
    const trimmed = text.trim();
    const value = NUMBER.test(trimmed) ? `${trimmed}${unit}` : trimmed;
    return value !== "" && accepts(value) ? value : null;
  };
  const type = (text: string, follow: boolean) => {
    setDraft(text);
    const value = valueOf(text);
    if (follow && value !== null) onChange(value);
  };
  const settle = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() === "") onChange(null);
    else if (lazy) {
      const value = valueOf(draft);
      if (value !== null && draft !== shownValue(props.value)) onChange(value);
    }
  };
  return (
    <InputGroup>
      <InputGroupInput
        size="sm"
        value={shown}
        aria-label={props.label}
        placeholder={props.placeholder}
        spellCheck={false}
        onChange={(event) => type(event.currentTarget.value, !lazy)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={settle}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") setDraft(null);
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          const number = /^(-?[\d.]+)(.*)$/.exec(shown.trim());
          if (number === null) return;
          event.preventDefault();
          const by = (event.key === "ArrowUp" ? 1 : -1) * step * (event.shiftKey ? 10 : 1);
          type(`${round(Number(number[1]) + by)}${number[2]}`, !lazy);
        }}
      />
      {props.mark === null ? null : (
        <InputGroupAddon>
          <span className="min-w-3 text-center text-muted-foreground text-xs" aria-hidden>
            {props.mark}
          </span>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

const BLACK = "#000000";

/** A color with a picker, and the app's own colors first. */
export function ColorField(props: {
  readonly label: string;
  readonly value: string;
  readonly system: DesignTokens | null;
  readonly onChange: (value: string | null) => void;
}) {
  const gt = useGT();
  const { onChange, value } = props;
  const hex = themeColorToHex(value);
  const none = hex === null || (hex.length === 9 && hex.endsWith("00"));
  const text = none ? "" : hex;
  // Kept while picking, as black and gray have no hue to read back.
  const [picking, setPicking] = useState<ReturnType<typeof hexToHsv> | null>(null);
  const hsv = picking ?? hexToHsv((hex ?? BLACK).slice(0, 7));
  const pick = (next: typeof hsv) => {
    setPicking(next);
    onChange(hsvToHex(next.h, next.s, next.v));
  };
  const swatches = [
    ...new Map((props.system?.colors ?? []).map((color) => [color.value, color])).values(),
  ].slice(0, 18);
  return (
    <div className="flex items-center gap-1.5">
      <Popover onOpenChange={() => setPicking(null)}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={props.label}
              className="size-6.5 shrink-0 cursor-pointer rounded-md border focus-visible:outline-2 focus-visible:outline-ring"
              style={{
                background: none
                  ? "linear-gradient(to top right, transparent 47%, red 47%, red 53%, transparent 53%), white"
                  : value,
              }}
            />
          }
        />
        <PopoverPopup align="end" side="left">
          <div className="flex w-52 flex-col gap-2">
            <ColorSaturationValuePlane label={props.label} value={hsv} onChange={pick} />
            <ColorHueSlider label={gt`Hue`} value={hsv.h} onChange={(h) => pick({ ...hsv, h })} />
            {swatches.length === 0 ? null : (
              <ul aria-label={gt`Your app's colors`} className="flex flex-wrap gap-1.5">
                {swatches.map((color) => (
                  <li key={color.value}>
                    <DesignHint
                      label={color.name ?? color.value}
                      trigger={
                        <button
                          type="button"
                          aria-label={color.name ?? color.value}
                          className="size-5 cursor-pointer rounded-sm border focus-visible:outline-2 focus-visible:outline-ring"
                          style={{ backgroundColor: color.value }}
                          onClick={() => {
                            setPicking(null);
                            onChange(color.value);
                          }}
                        />
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            <Button size="xs" variant="ghost" onClick={() => onChange("transparent")}>
              <T context="no color">None</T>
            </Button>
          </div>
        </PopoverPopup>
      </Popover>
      <ValueField
        label={props.label}
        mark={null}
        value={text}
        unit=""
        placeholder={gt({ context: "no color" })`None`}
        accepts={(color) => CSS.supports("color", color)}
        onChange={onChange}
      />
    </div>
  );
}
