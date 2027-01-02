import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  HTML_RENDER_DESIGN_PARAM,
  HTML_RENDER_INERT_LINKS_FRAGMENT,
  htmlRenderHeightFollower,
  htmlRenderShortcutsMessage,
  readHtmlRenderContentSize,
  readHtmlRenderKeyDown,
} from "@t3tools/shared/htmlRender";
import { readDesignLink } from "@t3tools/shared/design";
import { T } from "gt-react";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { cn } from "~/lib/utils";

import { postMessageFrom } from "../files/BrowserDocumentFrame";
import { Skeleton } from "../ui/skeleton";
import { designPageResource } from "./designPageSource";

const ESCAPE = [
  { key: "escape", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false },
] as const;

function pageSrc(assetUrl: string) {
  const src = new URL(assetUrl, window.location.href);
  src.searchParams.set(HTML_RENDER_DESIGN_PARAM, "");
  src.hash = HTML_RENDER_INERT_LINKS_FRAGMENT;
  return src.href;
}

interface DesignPageProps {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly title: string;
  /** The page takes clicks and typing itself, instead of the canvas. */
  readonly interactive: boolean;
  /** Keeps the page that shows, which the user types in, until they are done. */
  readonly hold?: boolean;
  readonly onHeight?: (attachmentId: string, height: number) => void;
  readonly onEscape: () => void;
  /** Follows a link to another design. */
  readonly onOpenDesign?: (id: string) => void;
  /** The page is there to ask things. */
  readonly onShown?: () => void;
}

/** A design's live page. A new revision loads behind the old one, so the frame never flashes. */
export function DesignPage(props: DesignPageProps) {
  const [shown, setShown] = useState(props.attachmentId);
  const pages =
    shown === props.attachmentId || props.hold === true ? [shown] : [shown, props.attachmentId];
  return pages.map((attachmentId) => (
    <DesignDocument
      key={attachmentId}
      {...props}
      attachmentId={attachmentId}
      incoming={attachmentId !== shown}
      onSettled={() => {
        if (attachmentId !== props.attachmentId) return;
        setShown(attachmentId);
        props.onShown?.();
      }}
    />
  ));
}

function DesignDocument(
  props: DesignPageProps & { readonly incoming: boolean; readonly onSettled: () => void },
) {
  const { environmentId, attachmentId } = props;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [followHeight] = useState(htmlRenderHeightFollower);
  const assetUrl = useLongLivedAssetUrl(
    src === null ? environmentId : null,
    designPageResource(attachmentId, props.title),
  );
  // The frame keeps the first URL it loads, so later mints do not reload the page.
  if (src === null && assetUrl._tag === "Success") setSrc(pageSrc(assetUrl.url));

  const onMessage = useEffectEvent((frame: HTMLIFrameElement, data: unknown) => {
    const size = readHtmlRenderContentSize(data);
    if (size !== undefined) {
      followHeight(size.height, frame.clientWidth, (height) => {
        if (frame.isConnected) props.onHeight?.(attachmentId, Math.ceil(height));
      });
      return;
    }
    if (!props.interactive) return;
    if (readHtmlRenderKeyDown(data)?.key === "Escape") props.onEscape();
    const linked = readDesignLink(data);
    if (linked !== undefined) props.onOpenDesign?.(linked);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the page's messages from commit on, before it can post its first height
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (src === null || frame === null) return;
    const view = frame.ownerDocument.defaultView ?? window;
    const listener = (event: MessageEvent) => {
      if (event.source === frame.contentWindow) onMessage(frame, event.data);
    };
    view.addEventListener("message", listener);
    return () => view.removeEventListener("message", listener);
  }, [src]);

  if (src === null) {
    return assetUrl._tag === "Failure" ? (
      <p className="absolute inset-0 flex items-center justify-center bg-background p-8 text-center text-4xl text-muted-foreground">
        <T>This design could not be loaded.</T>
      </p>
    ) : null;
  }
  return (
    <>
      {loaded || props.incoming ? null : <Skeleton className="absolute inset-0" />}
      <iframe
        ref={frameRef}
        data-design-page={props.incoming ? undefined : ""}
        src={src}
        title={props.title}
        // Never allow-same-origin: the opaque origin keeps the page out of the app's session.
        sandbox="allow-scripts allow-forms"
        tabIndex={props.interactive ? 0 : -1}
        className={cn(
          "absolute inset-0 size-full border-0 bg-white scheme-light",
          (!loaded || props.incoming) && "opacity-0",
          !props.interactive && "pointer-events-none",
        )}
        onLoad={(event) => {
          setLoaded(true);
          props.onSettled();
          const frame = event.currentTarget;
          if (frame.contentWindow === null) return;
          postMessageFrom(
            frame.ownerDocument.defaultView ?? window,
            frame.contentWindow,
            htmlRenderShortcutsMessage(ESCAPE, []),
          );
        }}
      />
    </>
  );
}
