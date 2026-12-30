import type { DesignFile } from "@t3tools/contracts/design";
import { htmlRenderFileName, stripDesignBootstrap } from "@t3tools/shared/htmlRender";

export const designPageResource = (attachmentId: string, title: string) => ({
  _tag: "attachment" as const,
  attachmentId,
  fileName: htmlRenderFileName(title),
  mimeType: "text/html",
  disposition: "inline" as const,
});

export const designFileResource = (attachmentId: string, file: DesignFile) => ({
  _tag: "attachment" as const,
  attachmentId,
  fileName: file.name,
  mimeType: file.mimeType,
  disposition: "inline" as const,
});

/** Served as bytes, so an HTML file downloads instead of rendering. */
export const designFileDownload = (attachmentId: string, file: DesignFile) => ({
  ...designFileResource(attachmentId, file),
  mimeType: "application/octet-stream",
  disposition: "attachment" as const,
});

/** The page as the agent wrote it. */
export async function readDesignPage(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return stripDesignBootstrap(await response.text());
}
