import { DESIGN_STYLE_NAMES, designElementMark } from "../design.ts";
import { DESIGN_ANSWER_METHOD, DESIGN_ASK_METHOD, DESIGN_OPEN_METHOD } from "./protocol.ts";

const MAX_TEXT = 200;
const MAX_HTML = 4000;
const MAX_MARKUP = 1_000_000;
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
  return steps.join(" > ") || element.localName;
}

// From the body down. Null for what is not in it.
function ancestry(element) {
  const line = [];
  for (let at = element; at; at = at.parentElement) {
    line.unshift(at);
    if (at === document.body) return line;
  }
  return null;
}

function elementOf(path) {
  return path.reduce((at, index) => at?.children[index], document.body) ?? null;
}

function nameOf(element) {
  if (element.id) return `${element.localName}#${element.id}`;
  const [first] = element.classList;
  return first ? `${element.localName}.${first}` : element.localName;
}

const isText = (node) => node.nodeType === Node.TEXT_NODE && node.data.trim() !== "";

function textNodeOf(element, at) {
  const nodes = [...element.childNodes];
  const texts = nodes.filter(isText);
  const pointed = at && document.caretRangeFromPoint?.(at.x, at.y)?.startContainer;
  const node = texts.includes(pointed) ? pointed : texts.length === 1 ? texts[0] : undefined;
  return node ? { index: nodes.indexOf(node), text: node.data } : null;
}

function describe(element, at) {
  const line = element && ancestry(element);
  if (!line) return null;
  const rect = element.getBoundingClientRect();
  const computed = getComputedStyle(element);
  return {
    tag: element.localName,
    selector: selectorOf(element),
    text: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_TEXT),
    html: element.outerHTML.slice(0, MAX_HTML),
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    path: line.slice(1).map((child, index) => [...line[index].children].indexOf(child)),
    mark: designElementMark(element.textContent ?? "", element.getAttribute("src")),
    parents: line.slice(0, -1).map(nameOf),
    siblings: element.parentElement?.children.length ?? 1,
    children: element.children.length,
    textNode: textNodeOf(element, at),
    styles: Object.fromEntries(
      DESIGN_STYLE_NAMES.map((name) => [name, computed.getPropertyValue(name)]),
    ),
  };
}

function elementAt({ x, y }) {
  const element = document.elementFromPoint(x, y);
  if (!element || element === document.body || element === document.documentElement) return null;
  // An icon's paths mean nothing on their own; the drawing is what the user points at.
  return element.closest("svg") ?? element;
}

const written = new Map();

function tryStyle(element, style) {
  if (!written.has(element)) written.set(element, element.getAttribute("style"));
  const before = written.get(element);
  if (before === null) element.removeAttribute("style");
  else element.setAttribute("style", before);
  for (const [name, value] of Object.entries(style)) {
    if (value === null) element.style.removeProperty(name);
    else element.style.setProperty(name, value);
  }
}

// Only the one text node turns into something to type in, as an element with other elements inside
// would let the user break those.
function editText(element, index) {
  const node = element.childNodes[index];
  if (!node || node.nodeType !== Node.TEXT_NODE) return Promise.resolve(null);
  const before = node.data;
  const field = document.createElement("t3-text");
  field.setAttribute("contenteditable", "plaintext-only");
  field.setAttribute("style", "outline:none;cursor:text;user-select:text;-webkit-user-select:text");
  field.textContent = before.trim();
  node.replaceWith(field);
  field.focus();
  getSelection()?.selectAllChildren(field);
  return new Promise((resolve) => {
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const text = field.textContent ?? "";
      const changed = keep && text.trim() !== before.trim();
      node.data = changed ? before.replace(before.trim(), () => text.trim()) : before;
      field.replaceWith(node);
      resolve(changed ? text.trim() : null);
    };
    field.addEventListener("blur", () => finish(true));
    // A button or link around the text would otherwise take the key or the click.
    field.addEventListener("click", (event) => event.preventDefault());
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Escape") finish(false);
      else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        finish(true);
      }
    });
  });
}

async function answer(question) {
  if (question.type === "at") return { element: describe(elementAt(question), question) };
  const element = elementOf(question.path);
  if (!element) return { element: null };
  switch (question.type) {
    case "path":
      return { element: describe(element) };
    case "try-style":
      tryStyle(element, question.style);
      return { element: describe(element) };
    case "edit-text": {
      const text = await editText(element, question.index);
      return { element: describe(element), text };
    }
    case "markup":
      return { element: null, text: element.outerHTML.slice(0, MAX_MARKUP) };
    default:
      return { element: null };
  }
}

// It would count as one of the page's own elements, which a path goes by.
document.currentScript?.remove();

if (window.parent !== window) {
  const post = (method, params) =>
    window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
  window.addEventListener("message", ({ data, source }) => {
    if (source !== window.parent || data?.jsonrpc !== "2.0" || data.method !== DESIGN_ASK_METHOD)
      return;
    const { id, question } = data.params ?? {};
    void answer(question)
      .catch(() => ({ element: null }))
      .then((result) => post(DESIGN_ANSWER_METHOD, { id, ...result }));
  });
  document.addEventListener("click", (event) => {
    const link = event.composedPath().find((node) => node.matches?.('a[href^="t3-design:"]'));
    if (!link || !event.isTrusted) return;
    event.preventDefault();
    post(DESIGN_OPEN_METHOD, { url: link.getAttribute("href") });
  });
}
