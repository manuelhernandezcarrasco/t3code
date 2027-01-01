import { assert, it } from "@effect/vitest";
import type { DesignElementChange } from "@t3tools/contracts/design";

import { editDesignHtml } from "./designEdit.ts";

const page = (body: string) =>
  `<!doctype html>\n<html><head><title>é</title></head>\n<body class=a>${body}</body></html>`;

const edit = (
  body: string,
  path: ReadonlyArray<number>,
  [tag, mark, siblings]: readonly [string, string, number],
  change: DesignElementChange,
) => {
  const result = editDesignHtml(page(body), { path, tag, mark, siblings, change });
  return "error" in result ? result.error : result.html.slice(page("").indexOf(">", 62) + 1, -14);
};

it("changes one element and leaves the rest of the source as it was", () => {
  const body = `<!-- 😀 --><p>One<p id=b STYLE='color:red;background:url("a;b")'>Fish &amp; <b>chips</b> now\n`;
  const at = [[1], ["p", "Fish & chips now", 2]] as const;
  const change = (next: DesignElementChange) => edit(body, ...at, next);
  assert.strictEqual(
    change({ type: "style", style: { color: "#fff", padding: "4px", margin: null } }),
    `<!-- 😀 --><p>One<p id=b style="background:url(&quot;a;b&quot;); color: #fff; padding: 4px">Fish &amp; <b>chips</b> now\n`,
  );
  assert.strictEqual(
    change({ type: "text", index: 2, was: "now", text: `<script>"$&"` }),
    `<!-- 😀 --><p>One<p id=b STYLE='color:red;background:url("a;b")'>Fish &amp; <b>chips</b> &lt;script&gt;"$&amp;"\n`,
  );
  assert.strictEqual(change({ type: "delete" }), "<!-- 😀 --><p>One");
  assert.strictEqual(
    edit(`<i>1</i> <i>2</i>`, [1], ["i", "2", 2], { type: "move-up" }),
    `<i>2</i> <i>1</i>`,
  );
  assert.strictEqual(
    edit(`<img srcset="a 2x" src=a.png>`, [0], ["img", "a.png", 1], {
      type: "attribute",
      name: "src",
      value: `b"c`,
    }).replaceAll("  ", " "),
    `<img src="b&quot;c">`,
  );
});

it("refuses an element the source does not have, such as one a script moved", () => {
  const body = `<button>Buy</button><button>Buy</button><table><tr><td>1</table><script>let a</script>`;
  const refused = (
    path: ReadonlyArray<number>,
    what: readonly [string, string, number],
    change: DesignElementChange = { type: "delete" },
  ) => assert.include(edit(body, path, what, change), "script of this page");
  // A third button came in front, so this is no longer the one the user clicked.
  refused([1], ["button", "Buy", 5]);
  refused([0], ["button", "Sell", 4]);
  refused([7], ["button", "Buy", 4]);
  // The browser added this one; there is no tag of it to change.
  refused([2, 0], ["tbody", "1", 1]);
  refused([3], ["script", "let a", 4], { type: "text", index: 0, was: "let a", text: "<b>" });
});
