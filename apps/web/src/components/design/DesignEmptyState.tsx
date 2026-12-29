import { T, useGT } from "gt-react";
import {
  AppWindowIcon,
  FrameIcon,
  LayoutDashboardIcon,
  PaletteIcon,
  SmartphoneIcon,
  type LucideIcon,
} from "lucide-react";

import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";

export function DesignEmptyState(props: {
  readonly loading: boolean;
  readonly error: string | null;
  readonly canEdit: boolean;
  readonly onWrite: (prompt: string) => void;
  readonly onOpenWorkspace: () => void;
}) {
  const gt = useGT();
  if (props.loading) return <div className="flex-1" aria-busy="true" />;
  if (props.error !== null) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>The design canvas could not be loaded</T>
          </EmptyTitle>
          <EmptyDescription>{props.error}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  // Sent to an agent, so the prompts stay English.
  const starters: ReadonlyArray<{ icon: LucideIcon; label: string; prompt: string }> = [
    {
      icon: AppWindowIcon,
      label: gt`A landing page, three ways`,
      prompt:
        "Design three different landing pages for this project on the design canvas. Give each its own layout, type and mood.",
    },
    {
      icon: PaletteIcon,
      label: gt`Redesign a screen we have`,
      prompt:
        "Look at how this project's main screen is built, draw it as it is today on the design canvas, then draw two better versions next to it.",
    },
    {
      icon: SmartphoneIcon,
      label: gt`A mobile flow, screen by screen`,
      prompt:
        "Draw the sign-up flow for this project on the design canvas, one phone screen per step.",
    },
    {
      icon: LayoutDashboardIcon,
      label: gt`A dashboard, one agent per idea`,
      prompt:
        "Design a dashboard for this project on the design canvas. Start three subagents at the same time, each with a different direction.",
    },
  ];
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FrameIcon />
        </EmptyMedia>
        <EmptyTitle>
          <T>Design before you build</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>
            Ask for screens in the chat and compare them here, side by side. Comment on what you
            like, then build the one you pick.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {props.canEdit ? (
        <EmptyContent>
          <div className="flex w-full flex-col gap-1.5">
            {starters.map(({ icon: Icon, label, prompt }) => (
              <Button
                key={label}
                variant="outline"
                size="multiline"
                className="justify-start text-start"
                onClick={() => props.onWrite(prompt)}
              >
                <Icon />
                {label}
              </Button>
            ))}
            <Button variant="ghost" onClick={props.onOpenWorkspace}>
              <T>Start from your running app</T>
            </Button>
          </div>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
