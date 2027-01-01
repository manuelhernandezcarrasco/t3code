import {
  type DesignAnswer,
  type DesignQuestion,
  designAskMessage,
  readDesignAnswer,
} from "@t3tools/shared/design";

import { postMessageFrom } from "../files/BrowserDocumentFrame";

const ANSWER_TIMEOUT_MS = 800;
const TYPING_CHECK_MS = 500;
let nextId = 0;

/** Asks a design's page about itself. Its origin is opaque, so only the page can tell. */
export function askDesignPage(
  frame: HTMLIFrameElement,
  question: DesignQuestion,
): Promise<DesignAnswer | null> {
  const page = frame.contentWindow;
  const view = frame.ownerDocument.defaultView;
  if (page === null || view === null) return Promise.resolve(null);
  const id = ++nextId;
  return new Promise((resolve) => {
    const settle = (answer: DesignAnswer | null) => {
      view.clearTimeout(timer);
      view.removeEventListener("message", onMessage);
      resolve(answer);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== page) return;
      const answer = readDesignAnswer(event.data);
      if (answer?.id === id) settle(answer);
    };
    // The user types as long as they like, unless the page goes away under them.
    const timer =
      question.type === "edit-text"
        ? view.setInterval(() => {
            if (frame.contentWindow !== page) settle(null);
          }, TYPING_CHECK_MS)
        : view.setTimeout(() => settle(null), ANSWER_TIMEOUT_MS);
    view.addEventListener("message", onMessage);
    // A page the user has not clicked in may only move the focus once it has it.
    if (question.type === "edit-text") frame.focus({ preventScroll: true });
    postMessageFrom(view, page, designAskMessage(id, question));
  });
}
