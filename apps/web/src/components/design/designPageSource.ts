import { htmlRenderFileName, stripDesignBootstrap } from "@t3tools/shared/htmlRender";

export const designPageResource = (attachmentId: string, title: string) => ({
  _tag: "attachment" as const,
  attachmentId,
  fileName: htmlRenderFileName(title),
  mimeType: "text/html",
  disposition: "inline" as const,
});

/** The page as the agent wrote it. */
export async function readDesignPage(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return stripDesignBootstrap(await response.text());
}
