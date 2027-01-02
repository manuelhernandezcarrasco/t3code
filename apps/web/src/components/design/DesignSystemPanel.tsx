import { type DesignTokenFormat, designTokensText } from "@t3tools/client-runtime/design-canvas";
import type { DesignTokens } from "@t3tools/contracts/design";
import { T, useGT } from "gt-react";
import { BracesIcon, ComponentIcon, PaletteIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";

import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";

/** Two letters that show most of a typeface, in any language. */
const TYPE_SAMPLE = "Ag";

function Section(props: { readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium text-muted-foreground text-xs">{props.title}</h3>
      {props.children}
    </section>
  );
}

/** What the screens saved from the app have in common. Agents get the same list. */
export function DesignSystemPanel(props: {
  readonly system: DesignTokens | null;
  readonly canEdit: boolean;
  readonly onOpenApp: () => void;
  readonly onDrawSheet: () => void;
}) {
  const gt = useGT();
  const { copyToClipboard } = useCopyToClipboard<string>({
    onCopy: (value) => toastManager.add({ type: "success", title: gt`Copied ${{ value }}` }),
  });
  const copy = (value: string) => copyToClipboard(value, value);
  const { copyToClipboard: copyCode } = useCopyToClipboard<null>({
    onCopy: () => toastManager.add({ type: "success", title: gt`Copied the style as code` }),
  });
  const { system } = props;
  if (system === null) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <PaletteIcon />
          </EmptyMedia>
          <EmptyTitle>
            <T>Your app's own style</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>
              Save a screen from your running app. Its colors, type and shapes show here, and every
              agent designs with them.
            </T>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" onClick={props.onOpenApp}>
            <T>Open your app</T>
          </Button>
        </EmptyContent>
      </Empty>
    );
  }
  const formats: ReadonlyArray<readonly [DesignTokenFormat, string]> = [
    ["css", gt`CSS variables`],
    ["tailwind", gt`Tailwind theme`],
    ["json", "JSON"],
  ];
  const swatches = [...new Map(system.colors.map((color) => [color.value, color])).values()];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3">
      <Section title={<T>Colors</T>}>
        <ul className="grid grid-cols-2 gap-1.5">
          {swatches.map(({ value, name }) => (
            <li key={value}>
              <button
                type="button"
                aria-label={gt`Copy ${{ value: name ?? value }}`}
                className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md p-1 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => copy(name === null ? value : `var(${name})`)}
              >
                <span
                  className="size-7 shrink-0 rounded-md border"
                  style={{ backgroundColor: value }}
                />
                <span className="flex min-w-0 flex-col font-mono text-2xs" dir="ltr">
                  {name === null ? null : <span className="truncate">{name}</span>}
                  <span className="truncate text-muted-foreground">{value}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={<T>Type</T>}>
        <ul className="flex flex-col gap-1">
          {system.type.map(({ family, size, weight, lineHeight }) => (
            <li
              key={`${family} ${size} ${weight} ${lineHeight}`}
              className="flex min-w-0 items-baseline gap-3"
            >
              <span
                className="w-14 shrink-0 overflow-hidden"
                style={{
                  fontFamily: `"${family}", sans-serif`,
                  fontSize: `min(${size}, 2rem)`,
                  fontWeight: weight,
                  lineHeight: 1.3,
                }}
                aria-hidden
              >
                {TYPE_SAMPLE}
              </span>
              <span className="min-w-0 truncate text-xs" dir="ltr">
                {family}
                <span className="text-muted-foreground">
                  {" "}
                  {`${size} / ${lineHeight} · ${weight}`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Section>
      {system.radii.length === 0 ? null : (
        <Section title={<T>Corners</T>}>
          <ul className="flex flex-wrap gap-2">
            {system.radii.map(({ value }) => (
              <li key={value} className="flex w-16 flex-col items-center gap-1">
                <span
                  className="size-10 border-2 border-foreground/40 bg-muted"
                  style={{ borderRadius: value }}
                />
                <span className="max-w-full truncate font-mono text-2xs" dir="ltr">
                  {value}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {system.shadows.length === 0 ? null : (
        <Section title={<T>Shadows</T>}>
          <ul className="flex flex-wrap gap-4 rounded-lg bg-white p-4">
            {system.shadows.map(({ value }) => (
              <li key={value}>
                <button
                  type="button"
                  aria-label={gt`Copy ${{ value }}`}
                  className="size-10 cursor-pointer rounded-md bg-white focus-visible:outline-2 focus-visible:outline-ring"
                  style={{ boxShadow: value }}
                  onClick={() => copy(value)}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Menu>
        <MenuTrigger render={<Button variant="outline" size="sm" />}>
          <BracesIcon />
          <T>Copy as code</T>
        </MenuTrigger>
        <MenuPopup>
          {formats.map(([format, label]) => (
            <MenuItem key={format} onClick={() => copyCode(designTokensText(system, format), null)}>
              {label}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
      {props.canEdit ? (
        <Button variant="outline" size="sm" onClick={props.onDrawSheet}>
          <ComponentIcon />
          <T>Draw a component sheet</T>
        </Button>
      ) : null}
    </div>
  );
}
