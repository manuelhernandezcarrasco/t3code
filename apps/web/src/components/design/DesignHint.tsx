import type { ReactElement } from "react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Names an icon button, and the key that does the same. */
export function DesignHint(props: {
  readonly label: string;
  readonly shortcut?: string;
  readonly side?: "top" | "bottom";
  readonly trigger: ReactElement;
}) {
  return (
    <SharedTooltipTrigger
      render={props.trigger}
      side={props.side ?? "top"}
      label={props.shortcut === undefined ? props.label : `${props.label} (${props.shortcut})`}
    />
  );
}
