// Turns the page as it looks now into one HTML document that needs neither its server nor its
// scripts, plus the styles it uses. Runs in an isolated world, so the page's patches of built-ins
// do not reach it.
(async () => {
  const MAX_ASSET_BYTES = 2_000_000;
  const MAX_ASSETS_BYTES = 12_000_000;
  const MAX_MEASURED = 4_000;
  const FETCH_TIMEOUT_MS = 5_000;
  const root = document.documentElement;
  const viewport = { width: innerWidth, height: innerHeight };
  let assetBytes = 0;

  const absolute = (url, base) => {
    try {
      return new URL(url, base).href;
    } catch {
      return url;
    }
  };
  const readDataUrl = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  // Someone looking at the copy may be on another device, where the app's localhost means nothing.
  const embedded = new Map();
  const embed = (url) => {
    if (!/^(?:https?|blob):/i.test(url)) return Promise.resolve(url);
    const known = embedded.get(url);
    if (known !== undefined) return known;
    const loading = (async () => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!response.ok) return url;
        const blob = await response.blob();
        if (blob.size > MAX_ASSET_BYTES || assetBytes + blob.size > MAX_ASSETS_BYTES) return url;
        assetBytes += blob.size;
        return await readDataUrl(blob);
      } catch {
        return url;
      }
    })();
    embedded.set(url, loading);
    return loading;
  };

  const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]*))\s*\)/g;
  const embedUrls = async (css, base) => {
    const urls = new Map();
    for (const [, double, single, bare] of css.matchAll(CSS_URL)) {
      const url = double ?? single ?? bare ?? "";
      if (url && !/^(?:data:|#)/i.test(url)) urls.set(url, "");
    }
    await Promise.all(
      [...urls.keys()].map(async (url) => urls.set(url, await embed(absolute(url, base)))),
    );
    return css.replace(CSS_URL, (match, double, single, bare) => {
      const next = urls.get(double ?? single ?? bare ?? "");
      return next === undefined ? match : `url("${next.replaceAll('"', "%22")}")`;
    });
  };

  // The canvas shows a page at its full height, where a vh would chase its own frame. The match
  // must follow a value separator, so class names such as `h-[100vh]` keep their selectors.
  const VIEWPORT_UNIT = /(?<=[\s(,:*/])(-?\d*\.?\d+)([sld]?)(vh|vb|vmin|vmax)\b/gi;
  const fixViewport = (css) =>
    css.replace(VIEWPORT_UNIT, (_match, amount, _size, unit) => {
      const side =
        unit.toLowerCase() === "vmin"
          ? Math.min(viewport.width, viewport.height)
          : unit.toLowerCase() === "vmax"
            ? Math.max(viewport.width, viewport.height)
            : viewport.height;
      return `${Math.round((Number(amount) * side) / 10) / 10}px`;
    });
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  // Fixed to what the user saw, not to the theme of whoever opens the canvas.
  const fixScheme = (condition) =>
    condition.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_match, scheme) =>
      (scheme.toLowerCase() === "dark") === dark ? "(min-width: 0px)" : "(max-width: 0px)",
    );

  const usedFonts = new Set();
  const usedAnimations = new Set();
  const matches = (scope, selector) => {
    // A rule for a state the page is not in, such as :hover, still belongs to its element.
    const plain = selector
      .replace(
        /::?(?:before|after|placeholder|selection|marker|backdrop|file-selector-button|first-line|first-letter|-(?:webkit|moz|ms)-[\w-]+(?:\([^)]*\))?)/gi,
        "",
      )
      .replace(
        /:(?:hover|focus-visible|focus-within|focus|active|visited|link|target|checked|disabled|enabled|autofill|open|popover-open|user-invalid|user-valid|invalid|valid|placeholder-shown|indeterminate|default)\b/gi,
        "",
      )
      .replace(/:host(?:-context)?(?:\([^)]*\))?/gi, "*");
    if (/^\s*(?:,|$)/.test(plain) || /[>+~\s]\s*(?:,|$)/.test(plain)) return true;
    try {
      return scope.querySelector(plain) !== null;
    } catch {
      return true;
    }
  };
  const cssOf = async (rules, scope, base) => {
    const parts = [];
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        const isRoot = /(?:^|,)\s*(?::root|html|body|\*|:host)\b/.test(rule.selectorText);
        if (isRoot || matches(scope, rule.selectorText)) {
          parts.push(fixViewport(await embedUrls(fixScheme(rule.cssText), base)));
        }
        continue;
      }
      if (rule instanceof CSSFontFaceRule) {
        const family = rule.style.getPropertyValue("font-family").replaceAll(/["']/g, "").trim();
        if (usedFonts.has(family.toLowerCase())) parts.push(await fontFace(rule, base));
        continue;
      }
      if (rule instanceof CSSKeyframesRule) {
        if (usedAnimations.has(rule.name)) parts.push(fixViewport(rule.cssText));
        continue;
      }
      if (rule instanceof CSSImportRule) {
        const href = absolute(rule.href, base);
        const imported = rule.styleSheet && readRules(rule.styleSheet);
        if (!imported) {
          parts.unshift(`@import url("${href}");`);
          continue;
        }
        const css = await cssOf(imported, scope, href);
        const layered = rule.layerName == null ? css : `@layer ${rule.layerName} {\n${css}\n}`;
        const media = rule.media.mediaText;
        parts.push(media ? `@media ${fixScheme(media)} {\n${layered}\n}` : layered);
        continue;
      }
      if (rule.cssRules && rule.cssText.includes("{")) {
        const inner = await cssOf(rule.cssRules, scope, base);
        const prelude = rule.cssText.slice(0, rule.cssText.indexOf("{")).trim();
        if (inner) parts.push(`${fixScheme(prelude)} {\n${inner}\n}`);
        continue;
      }
      parts.push(rule.cssText);
    }
    return parts.join("\n");
  };
  /** Keeps the first source, which is the one browsers use: every format of a font would be large. */
  const fontFace = async (rule, base) => {
    const source = /url\([^)]*\)(?:\s*format\([^)]*\))?/.exec(
      rule.style.getPropertyValue("src") || rule.cssText,
    )?.[0];
    if (source === undefined) return rule.cssText;
    const css = rule.cssText.replace(/src:\s*[^;]*;/, `src: ${source};`);
    // Unicode ranges the page never draws would only add weight.
    const range = rule.style.getPropertyValue("unicode-range");
    if (range && !drawsRange(range)) return "";
    return embedUrls(css, base);
  };
  let characters;
  const drawsRange = (range) => {
    characters ??= [...new Set(document.body?.innerText ?? "")].map((char) => char.codePointAt(0));
    const spans = range.split(",").flatMap((part) => {
      const found = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(part);
      if (!found) return [];
      return [
        [
          Number.parseInt(found[1].replaceAll("?", "0"), 16),
          Number.parseInt(found[2] ?? found[1].replaceAll("?", "F"), 16),
        ],
      ];
    });
    return characters.some((code) => spans.some(([from, to]) => code >= from && code <= to));
  };
  const readRules = (sheet) => {
    try {
      return [...sheet.cssRules];
    } catch {
      return null;
    }
  };
  const stylesOf = async (scope) => {
    const css = [];
    const links = [];
    for (const sheet of [...scope.styleSheets, ...(scope.adoptedStyleSheets ?? [])]) {
      if (sheet.disabled) continue;
      const rules = readRules(sheet);
      if (rules === null) {
        if (sheet.href) links.push(sheet.href);
        continue;
      }
      const text = await cssOf(rules, scope, sheet.href ?? document.baseURI);
      const media = sheet.media?.mediaText;
      if (text) css.push(media ? `@media ${fixScheme(media)} {\n${text}\n}` : text);
    }
    return { css: css.join("\n"), links };
  };

  const canvasImage = (canvas) => {
    try {
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  };
  const videoImage = (video) => {
    if (video.poster || video.videoWidth === 0) return video.poster || null;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    return canvasImage(canvas);
  };
  const picture = async (element, src) => {
    const image = document.createElement("img");
    for (const name of ["class", "id", "style"]) {
      const value = element.getAttribute(name);
      if (value !== null) image.setAttribute(name, value);
    }
    const { width, height } = element.getBoundingClientRect();
    image.setAttribute("width", String(Math.round(width)));
    image.setAttribute("height", String(Math.round(height)));
    image.setAttribute("alt", element.getAttribute("aria-label") ?? "");
    if (src) image.setAttribute("src", await embed(absolute(src, document.baseURI)));
    return image;
  };

  const DROPPED = new Set(["SCRIPT", "NOSCRIPT", "TEMPLATE", "BASE", "STYLE", "LINK", "META"]);
  const DROPPED_ATTRIBUTE =
    /^(?:on|nonce$|integrity$|srcset$|sizes$|loading$|autofocus$|autoplay$)/i;
  const ASSET_PATH = /^\/(?!\/)\S*\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:[?#]\S*)?$/i;
  const copyAttributes = async (from, to) => {
    for (const { name, value } of from.attributes) {
      if (DROPPED_ATTRIBUTE.test(name)) continue;
      let next = value;
      if (name === "style") {
        next = fixViewport(` ${await embedUrls(value, document.baseURI)}`).trim();
      } else if (ASSET_PATH.test(value)) {
        // A bare path would read as a file on the agent's machine.
        next = absolute(value, document.baseURI);
      }
      try {
        to.setAttribute(name, next);
      } catch {
        // Frameworks can set names that markup cannot spell; they style nothing.
      }
    }
  };
  const copyChildren = async (from, to) => {
    for (const child of from.childNodes) {
      const copied = await copy(child);
      if (copied !== null) to.append(copied);
    }
  };
  const copy = async (node) => {
    if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.data);
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    if (DROPPED.has(node.tagName)) return null;
    if (node.tagName === "CANVAS") return picture(node, canvasImage(node));
    if (node.tagName === "VIDEO") return picture(node, videoImage(node));
    if (["IFRAME", "OBJECT", "EMBED"].includes(node.tagName)) return picture(node, null);
    if (node.tagName === "SOURCE" && node.parentElement?.tagName === "PICTURE") return null;
    const element = document.createElementNS(node.namespaceURI, node.localName);
    await copyAttributes(node, element);
    if (node.tagName === "IMG" && (node.currentSrc || node.src)) {
      element.setAttribute("src", await embed(node.currentSrc || node.src));
    }
    if (node.localName === "image" && node.href?.baseVal) {
      element.setAttribute("href", await embed(absolute(node.href.baseVal, document.baseURI)));
    }
    if (node.tagName === "INPUT") {
      if (node.type === "checkbox" || node.type === "radio") {
        element.toggleAttribute("checked", node.checked);
      } else if (node.type !== "password" && node.type !== "file") {
        element.setAttribute("value", node.value);
      } else {
        element.removeAttribute("value");
      }
    }
    if (node.tagName === "OPTION") element.toggleAttribute("selected", node.selected);
    if (node.tagName === "TEXTAREA") {
      element.textContent = node.value;
      return element;
    }
    if (node.shadowRoot) {
      const template = document.createElement("template");
      template.setAttribute("shadowrootmode", "open");
      const { css } = await stylesOf(node.shadowRoot);
      if (css) {
        const style = document.createElement("style");
        style.textContent = css;
        template.content.append(style);
      }
      await copyChildren(node.shadowRoot, template.content);
      element.append(template);
    }
    await copyChildren(node, element);
    return element;
  };

  // Colors come back in the notation they were written in; painting one tells what it is.
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const hexes = new Map();
  const hexOf = (color) => {
    if (hexes.has(color)) return hexes.get(color);
    let hex = null;
    if (paint && color && CSS.supports("color", color)) {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = "#000";
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = paint.getImageData(0, 0, 1, 1).data;
      const parts = alpha === 255 ? [red, green, blue] : [red, green, blue, alpha];
      if (alpha > 0) hex = `#${parts.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    }
    hexes.set(color, hex);
    return hex;
  };
  const tally = () => {
    const uses = new Map();
    return {
      add: (value) => {
        const key = JSON.stringify(value);
        uses.set(key, (uses.get(key) ?? 0) + 1);
      },
      top: (limit) =>
        [...uses]
          .sort(([, a], [, b]) => b - a)
          .slice(0, limit)
          .map(([key, count]) => ({ ...JSON.parse(key), uses: count })),
    };
  };
  const readTokens = () => {
    const names = new Map();
    const rootStyle = getComputedStyle(root);
    for (const sheet of document.styleSheets) {
      const visit = (rules) => {
        for (const rule of rules ?? []) {
          if (
            rule instanceof CSSStyleRule &&
            /:root|^html\b|^\.dark\b|:host/.test(rule.selectorText)
          ) {
            for (const name of rule.style) {
              if (!name.startsWith("--") || name.startsWith("--tw-")) continue;
              const hex = hexOf(rootStyle.getPropertyValue(name).trim());
              if (hex !== null && !names.has(hex)) names.set(hex, name);
            }
          } else if (rule.cssRules) visit(rule.cssRules);
        }
      };
      visit(readRules(sheet));
    }
    const colors = tally();
    const type = tally();
    const radii = tally();
    const shadows = tally();
    const color = (value, role) => {
      const hex = hexOf(value);
      if (hex !== null) colors.add({ value: hex, role, name: names.get(hex) ?? null });
    };
    let measured = 0;
    for (const element of [root, ...root.querySelectorAll("body, body *")]) {
      if (measured >= MAX_MEASURED) break;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden") continue;
      measured += 1;
      for (const name of style.animationName.split(",")) usedAnimations.add(name.trim());
      for (const family of style.fontFamily.split(",")) {
        usedFonts.add(family.replaceAll(/["']/g, "").trim().toLowerCase());
      }
      color(style.backgroundColor, "background");
      if (Number.parseFloat(style.borderTopWidth) > 0) color(style.borderTopColor, "border");
      if (style.borderTopLeftRadius !== "0px") {
        radii.add({ value: style.borderTopLeftRadius.slice(0, 80) });
      }
      if (
        style.boxShadow !== "none" &&
        !/^rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(?:, rgba\(0, 0, 0, 0\) 0px 0px 0px 0px)*$/.test(
          style.boxShadow,
        )
      ) {
        shadows.add({ value: style.boxShadow.slice(0, 400) });
      }
      const hasText = [...element.childNodes].some(
        (child) => child.nodeType === Node.TEXT_NODE && child.data.trim() !== "",
      );
      if (!hasText) continue;
      color(style.color, "text");
      type.add({
        family: (style.fontFamily.split(",")[0] ?? "").replaceAll(/["']/g, "").trim().slice(0, 80),
        size: style.fontSize,
        weight: style.fontWeight,
        lineHeight: style.lineHeight,
      });
    }
    return {
      colors: colors.top(32),
      type: type.top(16),
      radii: radii.top(10),
      shadows: shadows.top(8),
    };
  };

  await Promise.race([
    document.fonts?.ready,
    new Promise((resolve) => setTimeout(resolve, FETCH_TIMEOUT_MS)),
  ]);
  const tokens = readTokens();
  const styles = await stylesOf(document);
  const page = document.implementation.createHTMLDocument(document.title);
  await copyAttributes(root, page.documentElement);
  await copyAttributes(document.body, page.body);
  await copyChildren(document.body, page.body);
  const backgroundOf = (element) => {
    const { backgroundColor, backgroundImage } = getComputedStyle(element);
    return hexOf(backgroundColor) === null && backgroundImage === "none" ? null : backgroundColor;
  };
  const background =
    backgroundOf(root) ?? backgroundOf(document.body) ?? (dark ? "#121212" : "#ffffff");
  // An app that fills the window keeps the height it had, instead of its frame's.
  const fills = Math.abs(root.getBoundingClientRect().height - viewport.height) < 1;
  for (const href of styles.links) {
    const link = page.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    page.head.append(link);
  }
  const style = page.createElement("style");
  style.textContent = [
    styles.css,
    `html { background-color: ${background};${fills ? ` height: ${viewport.height}px;` : ""} color-scheme: ${dark ? "dark" : "light"}; }`,
  ].join("\n");
  page.head.append(style);
  return {
    html: `<!doctype html>\n${page.documentElement.outerHTML}`,
    title: document.title,
    url: location.href,
    width: viewport.width,
    height: Math.max(root.scrollHeight, viewport.height),
    tokens,
  };
})();
