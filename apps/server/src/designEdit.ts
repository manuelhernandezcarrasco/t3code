import type { DesignElementEdit } from "@t3tools/contracts/design";
import { designElementMark } from "@t3tools/shared/design";
import { type DefaultTreeAdapterMap, parse } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
type Range = readonly [start: number, end: number];

const isElement = (node: Node): node is Element => "tagName" in node;
const childNodes = (node: Node): ReadonlyArray<Node> =>
  "childNodes" in node ? node.childNodes : [];
const childElements = (node: Node) => childNodes(node).filter(isElement);
const attribute = (element: Element, name: string) =>
  element.attrs.find((attr) => attr.name === name)?.value;

const textOf = (node: Node): string =>
  "value" in node && node.nodeName === "#text" ? node.value : childNodes(node).map(textOf).join("");

const escapeText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** Splits at semicolons that are not in a string or in brackets, such as those of a data URL. */
function declarations(css: string): ReadonlyArray<string> {
  const parts: string[] = [];
  let from = 0;
  let depth = 0;
  let quote: string | null = null;
  for (let at = 0; at < css.length; at += 1) {
    const char = css[at]!;
    if (char === "\\") at += 1;
    else if (quote !== null) quote = char === quote ? null : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === ";" && depth === 0) {
      parts.push(css.slice(from, at));
      from = at + 1;
    }
  }
  return [...parts, css.slice(from)].map((part) => part.trim()).filter((part) => part !== "");
}

/** The new values go last, so they win over a shorthand or longhand that was already there. */
function mergeStyle(css: string, style: Readonly<Record<string, string | null>>) {
  const names = new Set(Object.keys(style).map((name) => name.toLowerCase()));
  const kept = declarations(css).filter(
    (declaration) =>
      !names.has(declaration.slice(0, declaration.indexOf(":")).trim().toLowerCase()),
  );
  const added = Object.entries(style).flatMap(([name, value]) =>
    value === null || value.trim() === "" ? [] : [`${name}: ${value.trim()}`],
  );
  return [...kept, ...added].join("; ");
}

const splice = (html: string, [start, end]: Range, replacement: string) =>
  html.slice(0, start) + replacement + html.slice(end);

/** What these hold is not markup, so nothing in it may be escaped. */
const RAW_TEXT = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes", "noscript"]);

const SCRIPTED =
  "A script of this page draws this part, so it cannot be edited by hand. Ask an agent to change it.";

/**
 * Changes one element in a page's source and leaves every other character as it was. Returns why
 * not when the source does not have the element the user saw.
 */
export function editDesignHtml(
  html: string,
  { path, tag, mark, siblings: siblingCount, change }: DesignElementEdit,
): { readonly html: string } | { readonly error: string } {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const body = childElements(document)
    .flatMap(childElements)
    .find(({ tagName }) => tagName === "body");
  let element: Element | undefined = body;
  let siblings: ReadonlyArray<Element> = [];
  for (const index of path) {
    siblings = element === undefined ? [] : childElements(element);
    element = siblings[index];
  }
  const place = element?.sourceCodeLocation;
  const open = place?.startTag;
  const isIt = (other: Element) =>
    other.tagName.toLowerCase() === tag.toLowerCase() &&
    designElementMark(textOf(other), attribute(other, "src") ?? null) === mark;
  if (
    element === undefined ||
    !place ||
    !open ||
    !isIt(element) ||
    // A script that added a sibling shifts the path onto a twin, such as the next icon button.
    (path.length > 0 && siblings.length !== siblingCount && siblings.filter(isIt).length > 1)
  ) {
    return { error: SCRIPTED };
  }
  // What is still open at `</body>`, such as a last `<p>`, runs on over it to the end of the file.
  const bodyEnd = body?.sourceCodeLocation?.endTag?.startOffset ?? html.length;
  const rangeOf = (at: { readonly startOffset: number; readonly endOffset: number }): Range => [
    at.startOffset,
    Math.min(at.endOffset, bodyEnd),
  ];
  const whole = rangeOf(place);

  const withAttribute = (source: string, name: string, value: string | null) => {
    const at = place.attrs?.[name];
    const written = value === null ? "" : `${name}="${escapeAttribute(value)}"`;
    if (at) return splice(source, [at.startOffset, at.endOffset], written);
    if (value === null) return source;
    const end = open.startOffset + 1 + tag.length;
    return splice(source, [end, end], ` ${written}`);
  };

  switch (change.type) {
    case "style": {
      const value = mergeStyle(attribute(element, "style") ?? "", change.style);
      return { html: withAttribute(html, "style", value === "" ? null : value) };
    }
    case "attribute": {
      // From the back, so the first splice does not move what the second one replaces.
      const names = change.name === "src" ? ["src", "srcset"] : [change.name];
      const ordered = names.toSorted(
        (a, b) => (place.attrs?.[b]?.startOffset ?? 0) - (place.attrs?.[a]?.startOffset ?? 0),
      );
      return {
        html: ordered.reduce(
          (source, name) => withAttribute(source, name, name === change.name ? change.value : null),
          html,
        ),
      };
    }
    case "text": {
      const node = childNodes(element)[change.index];
      const at = node?.sourceCodeLocation;
      if (
        node === undefined ||
        node.nodeName !== "#text" ||
        RAW_TEXT.has(element.tagName) ||
        !at ||
        textOf(node).trim() !== change.was.trim()
      ) {
        return { error: SCRIPTED };
      }
      const range: Range = [at.startOffset, Math.min(at.endOffset, bodyEnd)];
      const source = html.slice(...range);
      const before = /^\s*/.exec(source)![0];
      const after = source.trim() === "" ? "" : /\s*$/.exec(source)![0];
      return {
        html: splice(html, range, before + escapeText(change.text.trim()) + after),
      };
    }
    case "delete":
      return path.length === 0 ? { error: SCRIPTED } : { html: splice(html, whole, "") };
    case "duplicate":
      return path.length === 0
        ? { error: SCRIPTED }
        : { html: splice(html, [whole[1], whole[1]], html.slice(...whole)) };
    case "move-up":
    case "move-down": {
      const index = path.at(-1) ?? 0;
      const other = siblings[change.type === "move-up" ? index - 1 : index + 1]?.sourceCodeLocation;
      if (!other?.startTag) return { error: "There is nothing there to trade places with." };
      const [first, second] = [whole, rangeOf(other)].toSorted(([a], [b]) => a - b) as [
        Range,
        Range,
      ];
      return {
        html:
          html.slice(0, first[0]) +
          html.slice(...second) +
          html.slice(first[1], second[0]) +
          html.slice(...first) +
          html.slice(second[1]),
      };
    }
  }
}
