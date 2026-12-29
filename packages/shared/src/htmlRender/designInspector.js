import { DESIGN_HIT_METHOD, DESIGN_HIT_RESULT_METHOD } from "./protocol.ts";

const MAX_TEXT = 200;
const MAX_HTML = 4000;
const MAX_DEPTH = 6;

function step(element) {
  const tag = element.localName;
  const twins = [...(element.parentElement?.children ?? [])].filter(
    (sibling) => sibling.localName === tag,
  );
  return twins.length > 1 ? `${tag}:nth-of-type(${twins.indexOf(element) + 1})` : tag;
}

// Ends at the nearest id, or gives up after a few steps: it only has to help an agent find the
// element in the page's source.
function selectorOf(element) {
  const steps = [];
  for (
    let at = element;
    at && at !== document.body && at !== document.documentElement && steps.length < MAX_DEPTH;
    at = at.parentElement
  ) {
    if (at.id) {
      steps.unshift(`#${CSS.escape(at.id)}`);
      break;
    }
    steps.unshift(step(at));
  }
  return steps.join(" > ");
}

function elementAt(x, y) {
  const element = document.elementFromPoint(x, y);
  if (!element || element === document.body || element === document.documentElement) return null;
  // An icon's paths mean nothing on their own; the drawing is what the user points at.
  const target = element.closest("svg") ?? element;
  const rect = target.getBoundingClientRect();
  return {
    tag: target.localName,
    selector: selectorOf(target),
    text: (target.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_TEXT),
    html: target.outerHTML.slice(0, MAX_HTML),
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  };
}

if (window.parent !== window) {
  window.addEventListener("message", ({ data, source }) => {
    if (source !== window.parent || data?.jsonrpc !== "2.0" || data.method !== DESIGN_HIT_METHOD)
      return;
    const { id, x, y } = data.params ?? {};
    window.parent.postMessage(
      {
        jsonrpc: "2.0",
        method: DESIGN_HIT_RESULT_METHOD,
        params: { id, element: elementAt(x, y) },
      },
      "*",
    );
  });
}
