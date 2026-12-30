import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasPage, Design } from "@t3tools/contracts/design";
import { Plural, T, useGT, Var } from "gt-react";
import { BotIcon, XIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import type { DesignAgentView } from "./useDesignAgents";

export function DesignAgentIcon(props: { readonly agent: DesignAgentView }) {
  const { provider } = props.agent;
  return provider === undefined ? (
    <BotIcon className="size-3.5 shrink-0" />
  ) : (
    <ProviderInstanceIcon
      driverKind={provider.driver}
      displayName={provider.displayName ?? provider.driver}
      size="compact"
      className="size-3.5"
      iconClassName="size-3.5"
    />
  );
}

function DesignAgentSubject(props: {
  readonly agent: DesignAgentView;
  readonly pages: ReadonlyArray<CanvasPage>;
  readonly designs: ReadonlyArray<Design>;
}) {
  const about = props.designs.filter(({ id }) => props.agent.designIds.includes(id));
  const [first] = about;
  if (first === undefined) return props.pages.find(({ id }) => id === props.agent.pageId)?.name;
  return about.length === 1 ? (
    first.title
  ) : (
    <T>
      <Plural
        n={about.length}
        one={
          <>
            <Var>{about.length}</Var> design
          </>
        }
      >
        <Var>{about.length}</Var> designs
      </Plural>
    </T>
  );
}

/** Every agent on the canvas: what it works on, how far it is, and the way to its chat. */
export function DesignAgents(props: {
  readonly agents: ReadonlyArray<DesignAgentView>;
  readonly pages: ReadonlyArray<CanvasPage>;
  readonly designs: ReadonlyArray<Design>;
  readonly openThreadId: ThreadId | null;
  readonly canEdit: boolean;
  readonly onOpen: (agent: DesignAgentView) => void;
  readonly onRemove: (agent: DesignAgentView) => void;
}) {
  const gt = useGT();
  if (props.agents.length === 0) return null;
  return (
    <section
      aria-label={gt`Agents on this canvas`}
      className="surface-glass flex min-h-0 w-60 flex-col rounded-xl border p-1 shadow-lg"
    >
      <h2 className="px-2 pt-1 pb-1.5 font-medium text-muted-foreground text-xs">
        <T>Agents</T>
      </h2>
      <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
        {props.agents.map((agent) => (
          <li key={agent.threadId} className="group/agent relative">
            <button
              type="button"
              aria-pressed={agent.threadId === props.openThreadId}
              className={cn(
                "flex w-full min-w-0 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-start text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
                agent.threadId === props.openThreadId && "bg-accent",
              )}
              onClick={() => props.onOpen(agent)}
            >
              <span className="mt-0.5">
                <DesignAgentIcon agent={agent} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium" dir={textDirection(agent.title)}>
                  {agent.title}
                </span>
                <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
                  {agent.status === null && !agent.working ? null : (
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1",
                        agent.status?.colorClass ?? "text-info-foreground",
                      )}
                    >
                      <span
                        className={cn("size-1.5 rounded-full", agent.status?.dotClass ?? "bg-info")}
                      />
                      {agent.status?.label ?? gt`Starting`}
                      <span aria-hidden>·</span>
                    </span>
                  )}
                  <span className="truncate" dir="auto">
                    <DesignAgentSubject agent={agent} pages={props.pages} designs={props.designs} />
                  </span>
                </span>
              </span>
            </button>
            {props.canEdit && !agent.working ? (
              <span className="absolute top-1.5 right-1.5 opacity-0 focus-within:opacity-100 group-hover/agent:opacity-100">
                <Button
                  aria-label={gt`Remove ${{ title: agent.title }} from the canvas`}
                  size="icon-xs"
                  variant="ghost-muted"
                  onClick={() => props.onRemove(agent)}
                >
                  <XIcon />
                </Button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
