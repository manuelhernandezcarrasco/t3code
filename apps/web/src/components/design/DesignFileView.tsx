import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesignFile } from "@t3tools/contracts/design";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { useTheme } from "~/hooks/useTheme";
import { useFormattingLocale } from "~/i18n/I18nProvider";

import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { designFileResource } from "./designPageSource";

/** A file on the canvas: the picture or video itself, or a card that says what it is. */
export function DesignFileView(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly file: DesignFile;
  /** Takes clicks itself, such as to play a video. */
  readonly interactive: boolean;
}) {
  const { file } = props;
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const shows = file.width !== null && !failed;
  const assetUrl = useLongLivedAssetUrl(
    shows && src === null ? props.environmentId : null,
    designFileResource(props.attachmentId, file),
  );
  // Keeps the first URL it loads, so later mints do not load the picture again.
  if (src === null && assetUrl._tag === "Success") setSrc(assetUrl.url);
  if (!shows || assetUrl._tag === "Failure") return <DesignFileCard file={file} />;
  if (src === null) return null;
  return file.mimeType.startsWith("video/") ? (
    <video
      src={src}
      aria-label={file.name}
      preload="metadata"
      playsInline
      controls={props.interactive}
      className="size-full object-contain"
      onError={() => setFailed(true)}
    />
  ) : (
    <img
      src={src}
      alt={file.name}
      decoding="async"
      draggable={false}
      className="size-full object-contain"
      onError={() => setFailed(true)}
    />
  );
}

function DesignFileCard(props: {
  readonly file: Pick<DesignFile, "name" | "mimeType" | "sizeBytes">;
}) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { resolvedTheme } = useTheme();
  const { file } = props;
  return (
    <div className="flex size-full items-center gap-6 overflow-hidden rounded-2xl border-2 bg-card p-6 text-card-foreground">
      <span className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-muted *:size-10!">
        <PierreEntryIcon
          pathValue={file.name}
          kind="file"
          mimeType={file.mimeType}
          theme={resolvedTheme}
        />
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="line-clamp-2 break-words font-medium text-2xl leading-tight" dir="auto">
          {file.name}
        </span>
        <span className="text-muted-foreground text-xl">
          {formatAttachmentSize(file.sizeBytes, messages, locale)}
        </span>
      </span>
    </div>
  );
}
