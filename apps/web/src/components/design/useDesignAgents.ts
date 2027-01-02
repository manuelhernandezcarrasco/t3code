import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DesignAgent } from "@t3tools/contracts/design";
import { useMessages } from "gt-react";

import { useQuietThreadShells } from "~/state/entities";
import { providersIgnoringCheckedAtAtom } from "~/state/server";

import { resolveThreadStatusPill } from "../Sidebar.logic";

export function useDesignAgents(
  environmentId: EnvironmentId,
  agents: ReadonlyArray<DesignAgent>,
  /** Launches still on their way, whose threads this client has not seen yet. */
  starting: ReadonlyMap<ThreadId, string>,
) {
  const m = useMessages();
  const shells = useQuietThreadShells();
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId)) ?? [];
  const threads = new Map(
    shells
      .filter((shell) => shell.environmentId === environmentId)
      .map((shell) => [shell.id, shell] as const),
  );
  return agents.flatMap(({ threadId, pageId, designIds }) => {
    const shell = threads.get(threadId);
    if (shell === undefined) {
      const title = starting.get(threadId);
      return title === undefined
        ? []
        : [
            {
              threadId,
              pageId,
              designIds,
              title,
              provider: undefined,
              status: null,
              working: true,
            },
          ];
    }
    // Finished with, as far as the user is concerned; the thread still opens from the sidebar.
    if (shell.archivedAt !== null || shell.settledOverride === "settled") return [];
    const pill = resolveThreadStatusPill({ thread: shell });
    return [
      {
        threadId,
        pageId,
        designIds,
        title: shell.title,
        provider: providers.find(
          ({ instanceId }) => instanceId === shell.modelSelection.instanceId,
        ),
        status: pill === null ? null : { ...pill, label: m(pill.label) },
        working: pill?.pulse === true,
      },
    ];
  });
}

export type DesignAgentView = ReturnType<typeof useDesignAgents>[number];
