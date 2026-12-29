import { type DesignElement, designHitMessage, readDesignHit } from "@t3tools/shared/design";

import { postMessageFrom } from "../files/BrowserDocumentFrame";

const ANSWER_TIMEOUT_MS = 800;
let nextId = 0;

/** Asks a design's page what sits at a point. Its origin is opaque, so only the page can tell. */
export function designElementAt(
  frame: HTMLIFrameElement,
  at: { readonly x: number; readonly y: number },
): Promise<DesignElement | null> {
  const page = frame.contentWindow;
  const view = frame.ownerDocument.defaultView;
  if (page === null || view === null) return Promise.resolve(null);
  const id = ++nextId;
  return new Promise((resolve) => {
    const settle = (element: DesignElement | null) => {
      view.clearTimeout(timeout);
      view.removeEventListener("message", onMessage);
      resolve(element);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== page) return;
      const hit = readDesignHit(event.data);
      if (hit?.id === id) settle(hit.element);
    };
    const timeout = view.setTimeout(() => settle(null), ANSWER_TIMEOUT_MS);
    view.addEventListener("message", onMessage);
    postMessageFrom(view, page, designHitMessage(id, at.x, at.y));
  });
}
