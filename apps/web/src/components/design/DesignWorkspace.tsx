import { useAtomValue } from "@effect/atom-react";
import {
  DESIGN_SCREENS_REQUEST,
  DESIGN_SYSTEM_REQUEST,
  designAnnotation,
  designBuildRequest,
  designCopyRequest,
  designRequestAgent,
  designVariationsRequest,
} from "@t3tools/client-runtime/design-canvas";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Design, DesignCreateInput } from "@t3tools/contracts/design";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DESIGN_DEVICES, type DesignElement } from "@t3tools/shared/design";
import { createModelSelection } from "@t3tools/shared/model";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  AppWindowIcon,
  BotIcon,
  ChevronDownIcon,
  FrameIcon,
  ImagesIcon,
  PaletteIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { randomUUID } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects, useServerConfigs } from "~/state/entities";
import { designEnvironment } from "~/state/designs";
import { useManagedPolicy } from "~/state/managedPolicy";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";

import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { SubagentPaneHeader } from "../chat/SideThreadPane";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { EmbeddedThreadPane } from "../workflows/WorkflowThreadPane";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { CanvasPageList, CanvasPageMenu } from "./CanvasPageList";
import { DesignAgentIcon, DesignAgents } from "./DesignAgents";
import { DesignApp } from "./DesignApp";
import { DesignCanvasView } from "./DesignCanvasView";
import { DesignSystemPanel } from "./DesignSystemPanel";
import { designViewportStore } from "./designViewportStore";
import {
  type DesignSearch,
  readLastDesignProject,
  rememberDesignProject,
} from "./designWorkspaceRoute";
import { type DesignAgentView, useDesignAgents } from "./useDesignAgents";
import { useCanvasPages } from "./useCanvasPages";
import { useDesignCanvas } from "./useDesignCanvas";
import { useDesignFiles } from "./useDesignFiles";
import { useDesignRequests } from "./useDesignRequests";

const NEW_AGENT = "new";
const projectKey = (project: EnvironmentProject) => `${project.environmentId}:${project.id}`;

const GROUP_LENGTH = 80;

/** T3 Design: one canvas per project, where the user and many agents work on its screens. */
export function DesignWorkspace() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/design" });
  const navigate = useNavigate();
  const serverConfigs = useServerConfigs();
  const projects = useProjects().filter(
    ({ environmentId, archivedAt }) =>
      archivedAt == null &&
      serverConfigs.get(environmentId)?.environment.capabilities.designs === true,
  );
  const [last] = useState(readLastDesignProject);
  const project =
    projects.find(
      ({ environmentId, id }) => environmentId === search.env && id === search.project,
    ) ??
    (search.project === undefined
      ? projects.find(
          ({ environmentId, id }) => environmentId === last?.environmentId && id === last.projectId,
        )
      : undefined) ??
    projects[0];
  const go = (next: DesignSearch) => void navigate({ to: "/design", search: next, replace: true });
  const openProject = (key: string) => {
    const next = projects.find((candidate) => projectKey(candidate) === key);
    if (next === undefined) return;
    rememberDesignProject({ environmentId: next.environmentId, projectId: next.id });
    go({ env: next.environmentId, project: next.id });
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("design", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <h1 className="shrink-0 font-medium text-sm max-sm:sr-only">{gt`T3 Design`}</h1>
          {project === undefined ? null : (
            <Menu>
              <MenuTrigger
                render={<Button size="sm" variant="ghost" aria-label={gt`Project on the canvas`} />}
              >
                <ProjectFavicon project={project} />
                <span
                  className="max-w-40 truncate max-sm:max-w-24"
                  dir={textDirection(project.title)}
                >
                  {project.title}
                </span>
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuRadioGroup value={projectKey(project)} onValueChange={openProject}>
                  {projects.map((candidate) => (
                    <MenuRadioItem
                      key={projectKey(candidate)}
                      value={projectKey(candidate)}
                      closeOnClick
                    >
                      {candidate.title}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          )}
          {project === undefined ? null : (
            <>
              <ToggleGroup
                size="sm"
                aria-label={gt`What to show`}
                value={[search.view ?? "canvas"]}
                onValueChange={([view]) => {
                  if (view === undefined) return;
                  go({ ...search, view: view === "app" ? "app" : undefined });
                }}
              >
                <ToggleGroupItem value="canvas">
                  <T>Canvas</T>
                </ToggleGroupItem>
                <ToggleGroupItem value="app">
                  <T context="the user's own running app, shown in a browser">Your app</T>
                </ToggleGroupItem>
              </ToggleGroup>
              <span className="flex-1" />
              <Button
                size="sm"
                variant={search.panel === "system" ? "secondary" : "ghost"}
                aria-pressed={search.panel === "system"}
                onClick={() =>
                  go({
                    ...search,
                    agent: undefined,
                    panel: search.panel === "system" ? undefined : "system",
                  })
                }
              >
                <PaletteIcon />
                <span className="hidden sm:inline">
                  <T>Design system</T>
                </span>
              </Button>
            </>
          )}
        </WorkspacePageHeader>
        {project === undefined ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FrameIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Add a project to design in</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Each project has one canvas for all of its screens.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ProjectDesigns
            key={projectKey(project)}
            project={project}
            search={{ ...search, env: project.environmentId, project: project.id }}
            onSearch={go}
          />
        )}
      </div>
    </SidebarInset>
  );
}

function ProjectDesigns(props: {
  readonly project: EnvironmentProject;
  readonly search: DesignSearch;
  readonly onSearch: (search: DesignSearch) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { project, search, onSearch } = props;
  const { environmentId } = project;
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId)) ?? [];
  const managedPolicy = useManagedPolicy(environmentId);
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(null);
  const modelSelection =
    pickedModel ?? scheduledTaskDefaultModel({ settings, providers, managedPolicy }, project);
  const {
    canvas,
    pages,
    designs,
    agents,
    loading,
    error,
    canEdit,
    change,
    pageUrl,
    fileDownloadUrl,
  } = useDesignCanvas(environmentId, project.id);
  const pageActions = useCanvasPages({
    environmentId,
    projectId: project.id,
    pages,
    designs,
    change,
  });
  const { reveal, shown: page } = pageActions;
  const files = useDesignFiles(environmentId, project.id);
  const create = useAtomCommand(designEnvironment.create, { reportFailure: false });
  const { send, release, starting } = useDesignRequests({
    project,
    modelSelection,
    runtimeMode: resolveProjectSettings(settings, project.id, project).settings.defaultRuntimeMode,
  });
  const agentViews = useDesignAgents(environmentId, agents, starting);
  const shownAgent = agentViews.find(({ threadId }) => threadId === search.agent) ?? null;
  // Applies to the selection it was made for; picking other screens starts over.
  const [agentChoice, setAgentChoice] = useState<{
    readonly about: string;
    readonly threadId: ThreadId | null;
  } | null>(null);

  const aboutKey = (about: ReadonlyArray<Design>) =>
    about.length === 0 ? (page?.id ?? "") : about.map(({ id }) => id).join("\n");
  const shownAgents = agents.filter(({ threadId }) =>
    agentViews.some((view) => view.threadId === threadId),
  );
  const agentFor = (about: ReadonlyArray<Design>): ThreadId | null => {
    if (page === null) return null;
    if (agentChoice?.about === aboutKey(about)) return agentChoice.threadId;
    return designRequestAgent(shownAgents, about, page.id, shownAgent?.threadId ?? null);
  };
  const ask = async (
    threadId: ThreadId | null,
    about: ReadonlyArray<Design>,
    element: DesignElement | null,
    text: string,
    title?: string,
  ) => {
    if (page === null) return false;
    const [first] = about;
    const subject =
      first === undefined
        ? page.name
        : about.length > 1
          ? gt`${{ title: first.title }} and ${{ count: about.length - 1 }} more`
          : element === null
            ? first.title
            : `${first.title} › ${element.tag}`;
    return send({
      threadId,
      page,
      designs: about,
      subject,
      text,
      title,
      annotation: designAnnotation({
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        page,
        designs: about,
        element,
        comment: "",
      }),
    });
  };
  const add = async (input: Omit<DesignCreateInput, "projectId">) => {
    const result = await create({ environmentId, input: { projectId: project.id, ...input } });
    if (result._tag === "Success") return result.value.design;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`The screen could not be added`,
        description:
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
      });
    }
    return null;
  };
  const addScreen = async (width: number = DESIGN_DEVICES.desktop) => {
    if (page === null) return;
    const design = await add({ title: gt`New screen`, width, pageId: page.id });
    if (design !== null) reveal([design.id]);
  };
  const duplicate = async (design: Design) => {
    const copy = await add({
      title: gt`${{ title: design.title }} copy`,
      copyOf: design.id,
    });
    if (copy !== null) reveal([copy.id]);
  };
  /** One agent and one copy of the design for each idea, all drawing at the same time. */
  const exploreWithAgents = async (design: Design, count: number, direction: string) => {
    const group =
      design.group ?? gt`Ideas for ${{ title: design.title }}`.slice(0, GROUP_LENGTH).trim();
    const added: Array<{ readonly copy: Design; readonly index: number }> = [];
    // One after the other, as each takes the next place in the row.
    for (let index = 1; index <= count; index += 1) {
      const copy = await add({
        title: gt`${{ title: design.title }}, idea ${{ number: index }}`,
        width: design.width,
        copyOf: design.id,
        group,
      });
      if (copy !== null) added.push({ copy, index });
    }
    reveal(added.map(({ copy }) => copy.id));
    await Promise.all(
      added.map(({ copy, index }) =>
        ask(null, [copy], null, designCopyRequest({ index, count, direction }), copy.title),
      ),
    );
  };
  const openAgent = (agent: DesignAgentView) => {
    const open = agent.threadId === search.agent;
    onSearch({ ...search, agent: open ? undefined : agent.threadId, panel: undefined });
    const about = designs.filter(({ id }) => agent.designIds.includes(id)).map(({ id }) => id);
    if (open) return;
    if (about.length > 0) reveal(about);
    else pageActions.open(agent.pageId);
  };
  const openApp = () => onSearch({ ...search, view: "app" });

  const askControls = (about: ReadonlyArray<Design>) => {
    const chosen = agentFor(about);
    const agent = agentViews.find(({ threadId }) => threadId === chosen) ?? null;
    return (
      <>
        {agent === null ? (
          <AgentModelPicker
            project={project}
            selection={modelSelection}
            onSelect={setPickedModel}
          />
        ) : null}
        {agentViews.length === 0 ? null : (
          <Menu>
            <MenuTrigger
              render={<Button size="sm" variant="ghost" aria-label={gt`Agent for this message`} />}
            >
              {agent === null ? <PlusIcon /> : <DesignAgentIcon agent={agent} />}
              <span className="max-w-28 truncate">
                {agent === null ? <T>New agent</T> : agent.title}
              </span>
            </MenuTrigger>
            <MenuPopup align="end" side="top">
              <MenuRadioGroup
                value={chosen ?? NEW_AGENT}
                onValueChange={(value: string) =>
                  setAgentChoice({
                    about: aboutKey(about),
                    threadId:
                      agentViews.find(({ threadId }) => threadId === value)?.threadId ?? null,
                  })
                }
              >
                <MenuRadioItem value={NEW_AGENT} closeOnClick>
                  <T>New agent</T>
                </MenuRadioItem>
                <MenuSeparator />
                {agentViews.map(({ threadId, title }) => (
                  <MenuRadioItem key={threadId} value={threadId} closeOnClick>
                    {title}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuPopup>
          </Menu>
        )}
      </>
    );
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {search.view === "app" ? (
          <DesignApp
            project={project}
            pageId={page?.id}
            scripts={resolveProjectScripts(settings, project)}
            onSaved={(design) => {
              const toastId = toastManager.add({
                type: "success",
                title: gt`Saved ${{ title: design.title }} to the canvas`,
                actionProps: {
                  children: gt`Show`,
                  onClick: () => {
                    reveal([design.id]);
                    onSearch({ ...search, view: undefined });
                    toastManager.close(toastId);
                  },
                },
              });
            }}
          />
        ) : loading || error !== null || page === null ? (
          <Empty>
            {error === null ? null : (
              <EmptyHeader>
                <EmptyTitle>
                  <T>The design canvas could not be loaded</T>
                </EmptyTitle>
                <EmptyDescription>{error}</EmptyDescription>
              </EmptyHeader>
            )}
          </Empty>
        ) : (
          <>
            <DesignCanvasView
              environmentId={environmentId}
              viewport={designViewportStore(environmentId, page.id)}
              page={page}
              pages={pages}
              pageActions={pageActions}
              designs={designs.filter(({ pageId }) => pageId === page.id)}
              files={files}
              fileDownloadUrl={fileDownloadUrl}
              canEdit={canEdit}
              pageUrl={pageUrl}
              onChange={(changes) => void change({ changes })}
              onComment={(about, element, comment) => ask(agentFor(about), about, element, comment)}
              onVariations={(design, options) =>
                void (options.delegate
                  ? exploreWithAgents(design, options.count, options.direction)
                  : ask(
                      agentFor([design]),
                      [design],
                      null,
                      designVariationsRequest(design, options),
                    ))
              }
              onBuild={(about, note) =>
                void ask(null, about, null, designBuildRequest(about, note))
              }
              onNew={() => void addScreen()}
              workspace={{
                agents: agentViews,
                askControls,
                onDuplicate: (design) => void duplicate(design),
                empty: (
                  <Empty size="compact">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <FrameIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        <T>Bring your app onto the canvas</T>
                      </EmptyTitle>
                      <EmptyDescription>
                        <T>
                          Save the screens you want to work on. Then select one, or a part of one,
                          and say what should change. Drop in images, logos and other files to
                          design from. Every request can be its own agent.
                        </T>
                      </EmptyDescription>
                    </EmptyHeader>
                    {canEdit ? (
                      <EmptyContent>
                        <div className="flex flex-wrap justify-center gap-2">
                          <Button onClick={openApp}>
                            <AppWindowIcon />
                            <T>Open your app</T>
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() => void ask(null, [], null, DESIGN_SCREENS_REQUEST)}
                          >
                            <ImagesIcon />
                            <T>Have an agent save the screens</T>
                          </Button>
                          <Button variant="outline" onClick={() => void addScreen()}>
                            <PlusIcon />
                            <T>Empty screen</T>
                          </Button>
                        </div>
                      </EmptyContent>
                    ) : null}
                  </Empty>
                ),
              }}
            />
            <div className="absolute top-3 left-3 md:hidden">
              <CanvasPageMenu
                pages={pages}
                designs={designs}
                canEdit={canEdit}
                actions={pageActions}
              />
            </div>
            <div className="pointer-events-none absolute top-3 bottom-56 left-3 flex flex-col gap-2 *:pointer-events-auto max-md:hidden">
              <nav
                aria-label={gt`Canvas pages`}
                className="surface-glass flex min-h-0 w-60 flex-col rounded-xl border p-1 shadow-lg"
              >
                <CanvasPageList
                  pages={pages}
                  designs={designs}
                  canEdit={canEdit}
                  actions={pageActions}
                />
              </nav>
              <DesignAgents
                agents={agentViews}
                pages={pages}
                designs={designs}
                openThreadId={search.agent ?? null}
                canEdit={canEdit}
                onOpen={openAgent}
                onRemove={({ threadId, pageId }) => {
                  release(threadId, pageId);
                  if (threadId === search.agent) onSearch({ ...search, agent: undefined });
                }}
              />
            </div>
          </>
        )}
      </div>
      {search.panel === "system" ? (
        <aside
          aria-label={gt`Design system`}
          className="flex w-80 max-w-full shrink-0 flex-col border-l max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-10 max-md:bg-background"
        >
          <PaneHeader
            title={gt`Design system`}
            onClose={() => onSearch({ ...search, panel: undefined })}
          />
          <DesignSystemPanel
            system={canvas?.system ?? null}
            canEdit={canEdit}
            onOpenApp={openApp}
            onDrawSheet={() => void ask(null, [], null, DESIGN_SYSTEM_REQUEST)}
          />
        </aside>
      ) : shownAgent !== null ? (
        <aside
          aria-label={gt`Agent chat`}
          className="flex w-96 max-w-full shrink-0 flex-col border-l max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-10 max-md:bg-background"
        >
          <SubagentPaneHeader
            title={shownAgent.title}
            leading={<DesignAgentIcon agent={shownAgent} />}
            onOpenInMainView={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(environmentId, shownAgent.threadId)),
              })
            }
            onClose={() => onSearch({ ...search, agent: undefined })}
          />
          <EmbeddedThreadPane
            key={shownAgent.threadId}
            threadRef={scopeThreadRef(environmentId, shownAgent.threadId)}
          />
        </aside>
      ) : null}
    </div>
  );
}

function PaneHeader(props: { readonly title: string; readonly onClose: () => void }) {
  const gt = useGT();
  return (
    <div className="flex h-9 shrink-0 items-center gap-1.5 border-b pr-1.5 pl-3">
      <h2 className="min-w-0 flex-1 truncate font-medium text-xs">{props.title}</h2>
      <Button aria-label={gt`Close`} size="icon-xs" variant="ghost-muted" onClick={props.onClose}>
        <XIcon />
      </Button>
    </div>
  );
}

function AgentModelPicker(props: {
  readonly project: EnvironmentProject;
  readonly selection: ModelSelection | null;
  readonly onSelect: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const { project, selection } = props;
  const settings = useEnvironmentSettings(project.environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(project.environmentId)) ?? [];
  const entries = providerInstanceEntriesFor(providers, settings, project.id);
  const instanceId = selection?.instanceId ?? entries[0]?.instanceId;
  if (instanceId === undefined) return <BotIcon className="size-4 text-muted-foreground" />;
  const model = selection?.model ?? "";
  return (
    <ProviderModelPicker
      environmentId={project.environmentId}
      activeInstanceId={instanceId}
      model={model}
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={getCustomModelOptionsByInstance(
        settings,
        providers,
        instanceId,
        model,
        { keepHiddenSelection: true },
      )}
      isComposerOwned={false}
      settingLabel={gt`Model for a new agent`}
      popupAlign="end"
      onInstanceModelChange={(next: ProviderInstanceId, nextModel) =>
        props.onSelect(createModelSelection(next, nextModel))
      }
    />
  );
}
