import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AnyRouter } from "@tanstack/react-router";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";
import { useComposerDraftStore } from "~/composerDraftStore";
import { readThreadShell } from "~/state/entities";
import { resolveThreadRouteTarget } from "~/threadRoutes";

export interface DesignSearch {
  readonly env?: EnvironmentId | undefined;
  readonly project?: ProjectId | undefined;
  /** The running app, to save screens from, instead of the canvas. */
  readonly view?: "app" | undefined;
  /** The agent whose chat is open beside the canvas. */
  readonly agent?: ThreadId | undefined;
  readonly panel?: "system" | undefined;
}

const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" && value.length <= 200 ? value : undefined;

export function readDesignSearch(raw: Record<string, unknown>): DesignSearch {
  const env = text(raw.env);
  const project = text(raw.project);
  const agent = text(raw.agent);
  return {
    env: env === undefined ? undefined : EnvironmentId.make(env),
    project: project === undefined ? undefined : ProjectId.make(project),
    view: raw.view === "app" ? "app" : undefined,
    agent: agent === undefined ? undefined : ThreadId.make(agent),
    panel: raw.panel === "system" ? "system" : undefined,
  };
}

const LAST_PROJECT_KEY = "t3code:design-project:v1";
const LastProject = Schema.NullOr(
  Schema.Struct({ environmentId: EnvironmentId, projectId: ProjectId }),
);

export function readLastDesignProject(): ScopedProjectRef | null {
  try {
    return getLocalStorageItem(LAST_PROJECT_KEY, LastProject);
  } catch {
    return null;
  }
}

export function rememberDesignProject(ref: ScopedProjectRef) {
  try {
    setLocalStorageItem(LAST_PROJECT_KEY, ref, LastProject);
  } catch {
    // Without storage the next visit starts on the first project.
  }
}

/** The canvas of the open thread's project, or none, which returns to the last one. */
export function designSearchForRoute(router: AnyRouter): DesignSearch {
  const target = resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const thread =
    target?.kind === "server"
      ? readThreadShell(target.threadRef)
      : target?.kind === "draft"
        ? useComposerDraftStore.getState().getDraftSession(target.draftId)
        : null;
  return thread === null ? {} : { env: thread.environmentId, project: thread.projectId };
}
