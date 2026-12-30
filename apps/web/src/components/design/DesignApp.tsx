import { useAtomValue } from "@effect/atom-react";
import { designAppScripts, designAppThreadId } from "@t3tools/client-runtime/design-canvas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { CanvasPageId } from "@t3tools/contracts/baseSchemas";
import type { Design } from "@t3tools/contracts/design";
import type { ProjectScript } from "@t3tools/contracts/project";
import {
  projectScriptRuntimeEnv,
  projectScriptTerminalInput,
} from "@t3tools/shared/projectScripts";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { AppWindowIcon, CameraIcon, PlayIcon, SquareTerminalIcon, XIcon } from "lucide-react";
import { lazy, type SubmitEvent, Suspense, useEffect, useRef, useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "~/appearanceFonts";
import { useThreadPreviewState } from "~/previewStateStore";
import { useEnvironmentSupportsServerBrowser } from "~/state/entities";
import { previewEnvironment } from "~/state/preview";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";
import { designEnvironment } from "~/state/designs";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { terminalEnvironment } from "~/state/terminal";
import { useKnownTerminalSessions } from "~/state/terminalSessions";
import { useAtomCommand } from "~/state/use-atom-command";

import { closePreviewSession } from "../preview/closePreviewSession";
import { openPreviewSession } from "../preview/openPreviewSession";
import { getConfiguredPreviewUrls } from "../preview/previewEmptyStateLogic";
import { PreviewLocalServerCard } from "../preview/PreviewLocalServerCard";
import { useDiscoveredLocalServers } from "../preview/useDiscoveredLocalServers";
import { usePreviewSession } from "../preview/usePreviewSession";
import { Button } from "../ui/button";
import { DiscoveryList, DiscoveryListRow } from "../ui/discovery-list";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";

const PreviewPanel = lazy(async () => ({
  default: (await import("../preview/PreviewPanel")).PreviewPanel,
}));

const TerminalViewport = lazy(async () => ({
  default: (await import("../ThreadTerminalDrawer")).TerminalViewport,
}));

const TERMINAL_SIZE = { cols: 120, rows: 30 };
const scriptTerminalId = (script: ProjectScript) => `app-${script.id}`;

/** A bare `localhost:3000` or `example.com` means a page, as in the address bar. */
const pageAddress = (value: string) =>
  /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `http://${value}`;

/** The project's own app, running beside the canvas, to save screens from. */
export function DesignApp(props: {
  readonly project: EnvironmentProject;
  /** Where saved screens go. */
  readonly pageId: CanvasPageId | undefined;
  readonly scripts: ReadonlyArray<ProjectScript>;
  readonly onSaved: (design: Design) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { project } = props;
  const { environmentId } = project;
  const packageJson = useEnvironmentQuery(
    props.scripts.length > 0
      ? null
      : projectEnvironment.readFile({
          environmentId,
          input: { cwd: project.workspaceRoot, relativePath: "package.json", allowMissing: true },
        }),
  ).data?.contents;
  const scripts = props.scripts.length > 0 ? props.scripts : designAppScripts(packageJson ?? "");
  const [appRef] = useState(() => scopeThreadRef(environmentId, designAppThreadId(project.id)));
  const supported = useEnvironmentSupportsServerBrowser(environmentId);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  usePreviewSession(appRef);
  const preview = useThreadPreviewState(appRef);
  const tab = Object.values(preview.sessions).find(
    ({ tabId, runtime }) => tabId === preview.activeTabId && runtime === "server",
  );
  const discovered = useDiscoveredLocalServers({
    environmentId,
    configuredUrls: getConfiguredPreviewUrls(scripts),
  });
  const isOwn = (server: (typeof discovered)[number]) =>
    server.terminal?.threadId === appRef.threadId;
  const servers = discovered.toSorted((a, b) => Number(isOwn(b)) - Number(isOwn(a)));
  const ownUrl = servers.find(isOwn)?.requestedUrl;
  const sessions = useKnownTerminalSessions({ environmentId, threadId: appRef.threadId }) ?? [];
  const isRunning = (script: ProjectScript) =>
    sessions.some(
      ({ target, state }) =>
        target.terminalId === scriptTerminalId(script) &&
        state.summary?.hasRunningSubprocess === true,
    );
  const runtimeEnv = projectScriptRuntimeEnv({ project: { cwd: project.workspaceRoot } });
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const closePreview = useAtomCommand(previewEnvironment.close, "preview close");
  const openTerminal = useAtomCommand(terminalEnvironment.open, { reportFailure: false });
  const writeTerminal = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const closeTerminal = useAtomCommand(terminalEnvironment.close, "terminal close");
  const capture = useAtomCommand(designEnvironment.capture, { reportFailure: false });
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const [address, setAddress] = useState("");
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const starting = useRef(false);
  const [terminalId, setTerminalId] = useState<string | null>(null);

  const report = (
    title: string,
    failure: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
  ) => {
    if (isAtomCommandInterrupted(failure)) return;
    toastManager.add({
      type: "error",
      title,
      description:
        errorDisplayMessage(squashAtomCommandFailure(failure), messages) ?? gt`An error occurred.`,
    });
  };
  const openPage = async (url: string) => {
    setOpening(true);
    // Always the server's browser: it is the one that can read a page back as a design.
    const result = await openPreviewSession({
      openPreview,
      threadRef: appRef,
      url,
      runtime: "server",
    });
    setOpening(false);
    if (result._tag === "Failure") return report(gt`Your app could not be opened`, result);
    setTerminalId(null);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the app a user started opens once the server reports its port.
  useEffect(() => {
    if (!starting.current || ownUrl === undefined) return;
    starting.current = false;
    void openPage(ownUrl);
  });
  const run = async (script: ProjectScript) => {
    const id = scriptTerminalId(script);
    setTerminalId(id);
    starting.current = true;
    if (isRunning(script)) return;
    const terminal = { threadId: appRef.threadId, terminalId: id };
    const opened = await openTerminal({
      environmentId,
      input: {
        ...terminal,
        ...TERMINAL_SIZE,
        cwd: project.workspaceRoot,
        env: runtimeEnv,
      },
    });
    if (opened._tag === "Failure")
      return report(gt`${{ name: script.name }} did not start`, opened);
    const written = await writeTerminal({
      environmentId,
      input: { ...terminal, data: projectScriptTerminalInput(script.command) },
    });
    if (written._tag === "Failure") report(gt`${{ name: script.name }} did not start`, written);
  };
  const save = async () => {
    if (tab === undefined || saving) return;
    setSaving(true);
    const result = await capture({
      environmentId,
      input: {
        projectId: project.id,
        threadId: appRef.threadId,
        tabId: tab.tabId,
        ...(props.pageId === undefined ? {} : { pageId: props.pageId }),
      },
    });
    setSaving(false);
    if (result._tag === "Failure") return report(gt`This screen could not be saved`, result);
    props.onSaved(result.value.design);
  };

  const shownTerminals = sessions.filter(({ target }) =>
    scripts.some((script) => scriptTerminalId(script) === target.terminalId),
  );
  const stop = () => {
    starting.current = false;
    setTerminalId(null);
    for (const { target } of shownTerminals)
      void closeTerminal({
        environmentId,
        input: { threadId: appRef.threadId, terminalId: target.terminalId },
      });
  };
  const terminalButton =
    shownTerminals.length === 0 ? null : (
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={terminalId !== null}
        onClick={() =>
          setTerminalId((shown) =>
            shown === null ? (shownTerminals[0]?.target.terminalId ?? null) : null,
          )
        }
      >
        <SquareTerminalIcon />
        <T>Terminal</T>
      </Button>
    );

  if (!supported) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>This environment has no browser</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Update its T3 Code server to open your app here and save screens from it.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {tab === undefined ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <Empty size="compact">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <AppWindowIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>Start from the app you have</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  Open your running app, go to a screen, and save it. It lands on the canvas as a
                  page you and your agents can change.
                </T>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <form
                className="flex w-full gap-2"
                onSubmit={(event: SubmitEvent) => {
                  event.preventDefault();
                  if (address.trim() !== "") void openPage(pageAddress(address.trim()));
                }}
              >
                <Input
                  dir="ltr"
                  aria-label={gt`Address of your app`}
                  placeholder="localhost:3000"
                  value={address}
                  onChange={(event) => setAddress(event.currentTarget.value)}
                />
                <Button type="submit" disabled={address.trim() === "" || opening}>
                  {opening ? <Spinner size="xs" /> : null}
                  <T context="verb, opens the page at an address">Open</T>
                </Button>
              </form>
              {scripts.length === 0 ? null : (
                <div className="flex w-full flex-col gap-2 text-start">
                  <h3 className="font-medium text-muted-foreground text-xs">
                    <T>Start it</T>
                  </h3>
                  <DiscoveryList>
                    {scripts.map((script) => (
                      <DiscoveryListRow
                        key={script.id}
                        icon={<PlayIcon className="size-4 shrink-0 text-muted-foreground" />}
                        title={script.name}
                        description={isRunning(script) ? gt`Running` : script.command}
                        onClick={() => void run(script)}
                      />
                    ))}
                  </DiscoveryList>
                </div>
              )}
              {servers.length === 0 ? null : (
                <div className="flex w-full flex-col gap-2 text-start">
                  <h3 className="font-medium text-muted-foreground text-xs">
                    <T>Running now</T>
                  </h3>
                  <DiscoveryList>
                    {servers.map((server) => (
                      <PreviewLocalServerCard
                        key={server.requestedUrl}
                        threadRef={appRef}
                        server={server}
                        disabled={opening}
                        onOpen={() => void openPage(server.requestedUrl)}
                      />
                    ))}
                  </DiscoveryList>
                </div>
              )}
              {terminalButton}
            </EmptyContent>
          </Empty>
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-col">
            <Suspense fallback={null}>
              <PreviewPanel mode="embedded" threadRef={appRef} tabId={tab.tabId} visible />
            </Suspense>
          </div>
          <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
            {terminalButton}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void closePreviewSession({
                  closePreview,
                  snapshot: tab,
                  tabId: tab.tabId,
                  threadRef: appRef,
                });
                stop();
              }}
            >
              <XIcon />
              <T>Close app</T>
            </Button>
            <span className="flex-1" />
            <Button disabled={saving} onClick={() => void save()}>
              {saving ? <Spinner size="xs" /> : <CameraIcon />}
              {saving ? <T>Saving…</T> : <T>Save this screen</T>}
            </Button>
          </div>
        </>
      )}
      {terminalId === null ? null : (
        <div className="flex h-64 shrink-0 flex-col border-t">
          <Suspense fallback={null}>
            <TerminalViewport
              visible
              advancedTypography={advancedTypography}
              threadRef={appRef}
              threadId={appRef.threadId}
              terminalId={terminalId}
              terminalLabel={gt`Terminal`}
              cwd={project.workspaceRoot}
              runtimeEnv={runtimeEnv}
              keybindings={keybindings}
              onSessionExited={() => setTerminalId(null)}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
