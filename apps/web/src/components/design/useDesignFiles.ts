import { arrangeDesignFiles } from "@t3tools/client-runtime/design-canvas";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  deletePendingAttachmentUpload,
  fileAttachmentTooLargeMessage,
  runAttachmentUploadCycle,
} from "@t3tools/client-runtime/state/attachments";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  CanvasPageId,
  DesignId,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts/baseSchemas";
import {
  DESIGN_FILE_MAX_BYTES,
  DESIGN_FILE_MAX_PIXELS,
  type DesignFile,
} from "@t3tools/contracts/design";
import { DESIGN_DEVICES, designFileSize } from "@t3tools/shared/design";
import * as Effect from "effect/Effect";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { uploadBytes } from "~/lib/attachmentUploadQueue";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import { randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { attachmentEnvironment } from "~/state/attachments";
import { designEnvironment } from "~/state/designs";
import { readPreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { toastManager } from "../ui/toast";

/** A file on its way to the canvas, already where it will land. */
export interface DesignUpload {
  readonly key: string;
  readonly pageId: CanvasPageId;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The local picture, or null for a file without one. */
  readonly preview: string | null;
}

/** Placed around this point, or where the function puts a block of this size. */
export type DesignFilesPlace = (block: { readonly width: number; readonly height: number }) => {
  readonly x: number;
  readonly y: number;
};

const PARALLEL_UPLOADS = 3;
/** For an SVG that names no size of its own. */
const SIZELESS_PICTURE = 512;
/** The server tells what a file is by its extension, which pasted data may lack. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "text/html": "html",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

function uploadName({ name, type }: File) {
  const extension = EXTENSIONS[type];
  const full =
    extension === undefined || /\.[a-z0-9]{1,10}$/i.test(name) ? name : `${name}.${extension}`;
  return full.trim().slice(-255).trim() || "file";
}

/** The server makes a design out of an HTML file, a desktop wide until its page is measured. */
const landingSize = (file: DesignFile) =>
  /\.html?$/i.test(file.name)
    ? { width: DESIGN_DEVICES.desktop, height: 900 }
    : designFileSize(file);

/** The size this browser shows it at, or null when it cannot show it. */
async function pictureSize(file: File, url: string) {
  if (file.type.startsWith("image/")) {
    const image = new Image();
    image.src = url;
    const decoded = await image.decode().then(
      () => true,
      () => false,
    );
    return decoded
      ? {
          width: image.naturalWidth || SIZELESS_PICTURE,
          height: image.naturalHeight || SIZELESS_PICTURE,
        }
      : null;
  }
  if (!file.type.startsWith("video/")) return null;
  const video = document.createElement("video");
  video.preload = "metadata";
  return new Promise<{ readonly width: number; readonly height: number } | null>((resolve) => {
    video.addEventListener("loadedmetadata", () =>
      resolve(video.videoWidth > 0 ? { width: video.videoWidth, height: video.videoHeight } : null),
    );
    video.addEventListener("error", () => resolve(null));
    video.src = url;
  });
}

/** Uploads files and puts them on a page of the canvas. */
export function useDesignFiles(environmentId: EnvironmentId, projectId: ProjectId) {
  const gt = useGT();
  const messages = useMessages();
  const addFile = useAtomCommand(designEnvironment.addFile, { reportFailure: false });
  const [uploads, setUploads] = useState<ReadonlyArray<DesignUpload>>([]);

  const fail = (name: string, description: string | null) =>
    toastManager.add({
      type: "error",
      title: gt`${{ name }} could not be added`,
      description: description ?? gt`An error occurred.`,
    });

  const send = async (source: File, file: DesignFile, upload: DesignUpload) => {
    const uploaded = await Effect.runPromise(
      runAttachmentUploadCycle({
        registry: appAtomRegistry,
        createUploadUrl: attachmentEnvironment.createUploadUrl,
        remove: attachmentEnvironment.remove,
        environmentId,
        upload: {
          type: "file",
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        },
        resolveUploadUrl: (relativeUrl) => {
          const base = readPreparedConnection(environmentId)?.httpBaseUrl;
          return base ? resolveAssetUrl(base, relativeUrl) : null;
        },
        transport: (url) =>
          Effect.tryPromise({
            try: (signal) => uploadBytes({ url, file: source, mimeType: file.mimeType, signal }),
            catch: attachmentUploadError,
          }),
      }),
    );
    const { attachmentId } = uploaded;
    if (uploaded.status === "failed") {
      fail(file.name, errorDisplayMessage(uploaded.error, messages));
    }
    const added =
      uploaded.status === "failed"
        ? null
        : await addFile({
            environmentId,
            input: {
              projectId,
              pageId: upload.pageId,
              attachmentId: uploaded.attachmentId,
              file,
              x: upload.x,
              y: upload.y,
            },
          });
    if (added?._tag === "Failure") {
      fail(file.name, errorDisplayMessage(squashAtomCommandFailure(added), messages));
    }
    // The canvas keeps its own copy.
    if (attachmentId !== null) {
      deletePendingAttachmentUpload({
        registry: appAtomRegistry,
        remove: attachmentEnvironment.remove,
        environmentId,
        attachmentId,
      });
    }
    return added?._tag === "Success" ? added.value.design.id : null;
  };

  /** Resolves to the ids of the designs it added. */
  const add = async (
    pageId: CanvasPageId,
    files: ReadonlyArray<File>,
    place: DesignFilesPlace,
  ): Promise<ReadonlyArray<DesignId>> => {
    const usable = files.filter((file) => {
      if (file.size > DESIGN_FILE_MAX_BYTES) {
        toastManager.add({
          type: "error",
          title: fileAttachmentTooLargeMessage(file.name, DESIGN_FILE_MAX_BYTES, messages),
        });
      } else if (file.size === 0) fail(file.name, gt`The file is empty.`);
      return file.size > 0 && file.size <= DESIGN_FILE_MAX_BYTES;
    });
    const measured = await Promise.all(
      usable.map(async (source) => {
        const url = URL.createObjectURL(source);
        const natural = await pictureSize(source, url);
        const size =
          natural !== null && Math.max(natural.width, natural.height) <= DESIGN_FILE_MAX_PIXELS
            ? natural
            : null;
        const isImage = size !== null && source.type.startsWith("image/");
        if (!isImage) URL.revokeObjectURL(url);
        const file: DesignFile = {
          name: uploadName(source),
          mimeType: source.type.slice(0, 100) || "application/octet-stream",
          sizeBytes: source.size,
          width: size?.width ?? null,
          height: size?.height ?? null,
        };
        return { source, file, preview: isImage ? url : null };
      }),
    );
    const boxes = arrangeDesignFiles(measured.map(({ file }) => landingSize(file)));
    const corner = place({
      width: Math.max(0, ...boxes.map((box) => box.x + box.width)),
      height: Math.max(0, ...boxes.map((box) => box.y + box.height)),
    });
    const jobs = measured.map(({ source, file, preview }, index) => {
      const box = boxes[index]!;
      const upload: DesignUpload = {
        ...box,
        key: randomUUID(),
        pageId,
        name: file.name,
        preview,
        x: Math.round(corner.x + box.x),
        y: Math.round(corner.y + box.y),
      };
      return { source, file, upload };
    });
    setUploads((current) => [...current, ...jobs.map(({ upload }) => upload)]);
    const added: Array<DesignId | null> = jobs.map(() => null);
    const waiting = [...jobs.entries()];
    const work = async () => {
      for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
        const [index, { source, file, upload }] = next;
        added[index] = await send(source, file, upload);
        setUploads((current) => current.filter(({ key }) => key !== upload.key));
        if (upload.preview !== null) URL.revokeObjectURL(upload.preview);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_UPLOADS }, work));
    return added.filter((id) => id !== null);
  };

  return { uploads, add };
}
