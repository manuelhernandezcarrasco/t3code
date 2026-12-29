import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { applyDesignChanges } from "@t3tools/client-runtime/state/designs";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { DesignChange } from "@t3tools/contracts/design";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { randomUUID } from "~/lib/utils";
import { assetEnvironment } from "~/state/assets";
import { designEnvironment } from "~/state/designs";
import { useEnvironmentQuery } from "~/state/query";
import { readPreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import { toastManager } from "../ui/toast";
import { designPageResource } from "./designPageSource";

/** A change the canvas already shows while the server saves it. */
interface PendingChange {
  readonly id: string;
  readonly changes: ReadonlyArray<DesignChange>;
  /** When the server saved it; designs it has changed carry at least this time. */
  readonly savedAt: string | undefined;
}

/** A project's canvas, with this client's own changes shown before the server confirms them. */
export function useDesignCanvas(environmentId: EnvironmentId, projectId: ProjectId | null) {
  const gt = useGT();
  const messages = useMessages();
  const { data, error } = useEnvironmentQuery(
    projectId === null ? null : designEnvironment.canvas({ environmentId, input: { projectId } }),
  );
  const canEdit = useAtomValue(designEnvironment.update.permissionAtom(environmentId));
  const update = useAtomCommand(designEnvironment.update, { reportFailure: false });
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const [pending, setPending] = useState<ReadonlyArray<PendingChange>>([]);
  const isShown = ({ changes, savedAt }: PendingChange) =>
    savedAt === undefined ||
    (data?.designs ?? []).some(
      ({ id, updatedAt }) => updatedAt < savedAt && changes.some((change) => change.id === id),
    );
  const canvas =
    data === null
      ? null
      : applyDesignChanges(
          data,
          pending.filter(isShown).flatMap(({ changes }) => changes),
        );

  const change = async (changes: ReadonlyArray<DesignChange>) => {
    if (projectId === null || changes.length === 0) return;
    const id = randomUUID();
    setPending((current) => [...current.filter(isShown), { id, changes, savedAt: undefined }]);
    const result = await update({ environmentId, input: { projectId, changes } });
    if (result._tag === "Success") {
      const savedAt = result.value.updatedAt;
      setPending((current) =>
        current.map((entry) => (entry.id === id ? { ...entry, savedAt } : entry)),
      );
      return;
    }
    setPending((current) => current.filter((entry) => entry.id !== id));
    if (isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: gt`The canvas could not be changed`,
      description:
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ?? gt`An error occurred.`,
    });
  };

  const pageUrl = async (attachmentId: string, title: string) => {
    const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
    if (!httpBaseUrl) return null;
    const result = await createAssetUrl({
      environmentId,
      input: { resource: designPageResource(attachmentId, title) },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
  };

  return {
    canvas,
    designs: canvas?.designs ?? [],
    agents: canvas?.agents ?? [],
    loading: projectId !== null && data === null && error === null,
    error: data === null ? error : null,
    canEdit,
    change,
    pageUrl,
  };
}
