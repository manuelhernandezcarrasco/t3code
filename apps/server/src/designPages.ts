import { DesignId, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import {
  type Design,
  DESIGN_FILE_MAX_BYTES,
  DESIGN_FILE_MAX_PIXELS,
  type DesignAddFileInput,
  type DesignCaptureInput,
  type DesignCopyInput,
  type DesignCreateInput,
  type DesignEditInput,
  DESIGN_MAX_WIDTH,
  DESIGN_MIN_WIDTH,
  DesignError,
  type DesignFile,
  type DesignImageInput,
  type DesignImageResult,
} from "@t3tools/contracts/design";
import { DESIGN_DEVICES, designFileSize, designPageUrl } from "@t3tools/shared/design";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Mime from "effect/http/Mime";

import { readImageDimensionsFromHeader } from "./assets/MediaFile.ts";
import { extractedTextPath, resolveAttachmentRelativePath } from "./attachmentPaths.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  removeAttachmentFiles,
  resolveAttachmentPathById,
} from "./attachmentStore.ts";
import { makeIsServerInternalPath } from "./auth/serverInternalPaths.ts";
import * as ServerConfig from "./config.ts";
import * as DesignCanvas from "./designCanvas.ts";
import { editDesignHtml } from "./designEdit.ts";
import * as HtmlRender from "./htmlRender/HtmlRender.ts";
import * as AttachmentClaims from "./orchestration-v2/AttachmentClaims.ts";
import * as ServerBrowser from "./preview/ServerBrowser.ts";
import * as DocumentText from "./provider/DocumentText.ts";

type SaveInput = Parameters<DesignCanvas.DesignCanvasService["Service"]["save"]>[0];

export interface OpenedDesignFile {
  /** A copy under its own name, which the caller may edit. */
  readonly path?: string;
  /** What it says, when it is text or a document. */
  readonly text?: string;
  readonly picture?: { readonly mimeType: string; readonly data: string };
}

/** What gets onto the canvas other than an agent's drawings, and how agents read the files. */
export class DesignPages extends Context.Service<
  DesignPages,
  {
    /** Adds an empty page, or a copy of another design. */
    readonly create: (input: DesignCreateInput) => Effect.Effect<Design, DesignError>;
    /** Adds the page a browser tab shows. */
    readonly capture: (input: CaptureInput) => Effect.Effect<Design, DesignError>;
    /** Copies designs, files and notes to a page, also from another project's canvas. */
    readonly copy: (input: DesignCopyInput) => Effect.Effect<ReadonlyArray<DesignId>, DesignError>;
    /** Saves the user's own change to one element as the design's next revision. */
    readonly edit: (input: DesignEditInput) => Effect.Effect<Design, DesignError>;
    /** A picture of the design as it shows now. */
    readonly image: (input: DesignImageInput) => Effect.Effect<DesignImageResult, DesignError>;
    /** Adds a file the user uploaded; an HTML page as a design that can be edited. */
    readonly addFile: (input: DesignAddFileInput) => Effect.Effect<Design, DesignError>;
    /** Adds a file on this machine, for an agent that may read it. */
    readonly addLocalFile: (
      input: Pick<SaveInput, "projectId" | "page" | "title" | "group"> & {
        readonly path: string;
        readonly drawnBy: { readonly threadId: ThreadId; readonly model: string | null };
      },
    ) => Effect.Effect<Design, DesignError>;
    readonly openFile: (
      design: Design,
      options: { readonly asFile: boolean },
    ) => Effect.Effect<OpenedDesignFile, DesignError>;
    /** Puts the canvas files a page names as `t3-design:<id>` into it, so it needs no other file. */
    readonly inlineFiles: (html: string) => Effect.Effect<string, DesignError>;
  }
>()("t3/designPages") {}

type CaptureInput = Omit<DesignCaptureInput, "pageId"> & Pick<SaveInput, "group" | "page">;

/** The pictures every provider's models can look at. */
const VIEWABLE_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_VIEWABLE_BYTES = 5 * 1024 * 1024;
const TEXT_FILE = /^\.(?:svg|txt|md|csv|json|xml|css|scss|less|html?|ya?ml|js|jsx|ts|tsx)$/;
const MAX_TEXT_LENGTH = 200_000;
const CANVAS_FILE = new RegExp(`${designPageUrl("design:")}[0-9a-f-]{36}`, "g");
const HTML_FILE = /\.html?$/i;
const MIME_TYPE = /^[\w.+-]+\/[\w.+-]+$/;

/** An SVG's size, which its header does not hold like other pictures. */
function svgSize(svg: string) {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  const viewBox = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(
    root,
  );
  const attribute = (name: string) =>
    new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, "i").exec(root)?.[1];
  const [width, height] = [
    viewBox?.[1] ?? attribute("width"),
    viewBox?.[2] ?? attribute("height"),
  ].map((value) => Math.ceil(Number(value)));
  return width && height && Math.max(width, height) <= DESIGN_FILE_MAX_PIXELS
    ? { width, height }
    : null;
}

/** The first screen of each device, so an empty page looks like one. */
const blankHeight = (width: number) => (width < 600 ? 844 : 900);
const blankPage = (width: number) =>
  `<!doctype html>\n<html><head><meta charset="utf-8"></head><body style="min-height:${blankHeight(width)}px"></body></html>`;

const TITLE_LENGTH = 200;

function captureTitle(page: { readonly title: string; readonly url: string }) {
  const { pathname } = new URL(page.url);
  // Apps often give every screen one title; the path tells them apart.
  const place = pathname === "/" ? "" : pathname;
  const title = [page.title.trim(), place].filter((part) => part !== "").join(" · ");
  return (title || page.url).slice(0, TITLE_LENGTH).trim();
}

const make = Effect.gen(function* () {
  const canvas = yield* DesignCanvas.DesignCanvasService;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const browser = yield* ServerBrowser.ServerBrowser;
  const fileSystem = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  const services = yield* Effect.context<
    FileSystem.FileSystem | ServerConfig.ServerConfig | DocumentText.DocumentText
  >();
  const documents = yield* DocumentText.DocumentText;

  const fail = (cause: { readonly message: string }) =>
    new DesignError({ message: cause.message, cause });

  const storagePath = (attachmentId: string) =>
    resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId });

  const shownRevision = (design: Design, revision = design.revision) => {
    const shown = design.revisions.find((saved) => saved.revision === revision);
    return shown === undefined
      ? Effect.fail(
          new DesignError({
            message: `The page of "${design.title}" is missing.`,
            designId: design.id,
          }),
        )
      : Effect.succeed(shown);
  };

  // A deleted project's pages go when the next page needs room, as nothing can show them.
  const removeFiles = (attachmentIds: ReadonlyArray<string>) =>
    Effect.forEach(
      attachmentIds,
      (attachmentId) => {
        const path = storagePath(attachmentId);
        return path === null ? Effect.void : removeAttachmentFiles(fileSystem, path);
      },
      { discard: true },
    );
  const removeOrphans = canvas.forgetDeletedProjects.pipe(
    Effect.flatMap(removeFiles),
    Effect.catch((cause) =>
      Effect.logWarning("Could not remove the designs of a deleted project.", cause),
    ),
  );

  const add = Effect.fnUntraced(function* (
    input: {
      readonly projectId: ProjectId;
      readonly html: string;
      readonly title: string;
      readonly group?: string | undefined;
      readonly width: number;
      readonly height: number;
    } & Pick<SaveInput, "capture" | "page">,
  ) {
    yield* removeOrphans;
    const { html, ...page } = input;
    return yield* htmlRender
      .publishDesign(
        { html, owner: input.projectId, width: input.width, localImages: "ready" },
        ({ attachmentId, heights }) =>
          canvas.save({
            ...page,
            height: heights?.find(([width]) => width === input.width)?.[1] ?? input.height,
            attachmentId,
            drawnBy: null,
          }),
      )
      .pipe(Effect.mapError((error) => (error._tag === "DesignError" ? error : fail(error))));
  });

  const create = Effect.fn("DesignPages.create")(function* (input: DesignCreateInput) {
    const { copyOf, group, pageId, projectId, title } = input;
    if (copyOf === undefined) {
      const width = input.width ?? DESIGN_DEVICES.desktop;
      return yield* add({
        projectId,
        page: pageId,
        title,
        group,
        width,
        html: blankPage(width),
        height: blankHeight(width),
      });
    }
    const source = yield* canvas.get(copyOf);
    const { design } = source;
    const width = input.width ?? design.width;
    const shown = yield* shownRevision(design);
    if (design.file !== null) {
      if (source.projectId !== projectId) {
        return yield* new DesignError({ message: "This file is on another project's canvas." });
      }
      // The copy shares the stored file, which stays until the project itself is deleted.
      return yield* canvas.save({
        projectId,
        page: pageId ?? design.pageId,
        title,
        group: group ?? design.group ?? undefined,
        width,
        height: shown.height,
        attachmentId: shown.attachmentId,
        file: design.file,
        drawnBy: null,
      });
    }
    const html = yield* htmlRender
      .readDesign(shown.attachmentId)
      .pipe(Effect.mapError((error) => fail(error)));
    return yield* add({
      projectId,
      page: pageId ?? design.pageId,
      title,
      group: group ?? design.group ?? undefined,
      width,
      html,
      height: shown.height,
    });
  });

  /** Another project's files go when it is deleted, so its designs bring their own along. */
  const ownFile = Effect.fnUntraced(function* (projectId: ProjectId, attachmentId: string) {
    const source = storagePath(attachmentId);
    const extension = source === null ? "" : path.extname(source);
    const id = createAttachmentId(projectId, extension);
    const target =
      id === null
        ? null
        : resolveAttachmentRelativePath({
            attachmentsDir: config.attachmentsDir,
            relativePath: `${id}${extension}`,
          });
    if (source === null || id === null || target === null) {
      return yield* new DesignError({ message: "The design's page could not be read." });
    }
    yield* fileSystem.copyFile(source, target).pipe(Effect.mapError(fail));
    const text = extractedTextPath(source);
    yield* fileSystem.exists(text).pipe(
      Effect.flatMap((exists) =>
        exists ? fileSystem.copyFile(text, extractedTextPath(target)) : Effect.void,
      ),
      Effect.ignore,
    );
    return id;
  });

  const copy = Effect.fn("DesignPages.copy")(function* (input: DesignCopyInput) {
    yield* removeOrphans;
    const { at, ids, pageId, projectId, revision } = input;
    const sources = yield* Effect.forEach(new Set(ids), canvas.get);
    const made: string[] = [];
    return yield* Effect.uninterruptible(
      Effect.forEach(sources, ({ design, projectId: from }) =>
        Effect.gen(function* () {
          if (design.note !== null) return { design };
          const saved = yield* shownRevision(design, revision);
          if (from === projectId) return { design, revision: saved.revision };
          const attachmentId = yield* ownFile(projectId, saved.attachmentId);
          made.push(attachmentId);
          return { design, revision: saved.revision, attachmentId };
        }),
      ).pipe(
        Effect.flatMap((copies) => canvas.copy({ projectId, pageId, at, copies })),
        Effect.onError(() => removeFiles(made).pipe(Effect.ignore)),
      ),
    );
  });

  const edit = Effect.fn("DesignPages.edit")(function* (input: DesignEditInput) {
    const { edit, id, projectId, revision } = input;
    const { design, projectId: owner } = yield* canvas.get(id);
    if (owner !== projectId || design.file !== null || design.note !== null) {
      return yield* new DesignError({ message: "Only a drawn page can be edited.", designId: id });
    }
    const shown = yield* shownRevision(design, revision);
    const { change } = edit;
    const tall =
      change.type === "style"
        ? Object.values(change.style).flatMap((value) =>
            value === null ? [] : (HtmlRender.findInCss(value) ?? []),
          )
        : [];
    if (tall.length > 0) {
      return yield* new DesignError({
        message: `A frame is as tall as its page, so ${tall[0]} has no size to follow. Use px.`,
        designId: id,
      });
    }
    const source = yield* htmlRender.readDesign(shown.attachmentId).pipe(Effect.mapError(fail));
    const edited = editDesignHtml(source, edit);
    if ("error" in edited) {
      return yield* new DesignError({ message: edited.error, designId: id });
    }
    const html = change.type === "attribute" ? yield* inlineFiles(edited.html) : edited.html;
    const { height } = shown;
    const saved = yield* htmlRender
      .publishDesign(
        { html, owner: projectId, width: design.width, localImages: "ready", measure: false },
        ({ attachmentId }) =>
          canvas.save({
            projectId,
            id,
            title: design.title,
            width: design.width,
            height,
            attachmentId,
            drawnBy: null,
            changes: revision,
          }),
      )
      .pipe(Effect.mapError((error) => (error._tag === "DesignError" ? error : fail(error))));
    yield* canvas.forgetOldEdits(id).pipe(
      Effect.flatMap(removeFiles),
      Effect.catch((cause) => Effect.logWarning("Could not remove old edits of a design.", cause)),
    );
    return saved;
  });

  const image = Effect.fn("DesignPages.image")(function* (input: DesignImageInput) {
    const { design, projectId } = yield* canvas.get(input.id);
    if (projectId !== input.projectId || design.file !== null || design.note !== null) {
      return yield* new DesignError({
        message: "Only a drawn page has a picture.",
        designId: input.id,
      });
    }
    const { attachmentId } = yield* shownRevision(design);
    const picture = yield* htmlRender
      .designImage({ attachmentId, width: design.width, scale: input.scale })
      .pipe(Effect.mapError(fail));
    return {
      png: picture.png,
      complete: picture.capturedHeight >= picture.contentHeight,
    } satisfies DesignImageResult;
  });

  const capture = Effect.fn("DesignPages.capture")(function* (input: CaptureInput) {
    const page = yield* browser
      .capturePage({ threadId: input.threadId, tabId: input.tabId })
      .pipe(Effect.mapError((error) => fail(error)));
    return yield* add({
      projectId: input.projectId,
      page: input.page,
      title: input.title ?? captureTitle(page),
      group: input.group,
      width: Math.min(DESIGN_MAX_WIDTH, Math.max(DESIGN_MIN_WIDTH, page.width)),
      height: page.height,
      html: page.html,
      capture: { url: page.url, tokens: page.tokens },
    });
  });

  const addFile = Effect.fn("DesignPages.addFile")(function* (input: DesignAddFileInput) {
    yield* removeOrphans;
    const { attachmentId, file, pageId, projectId, x, y } = input;
    // Uninterruptible once claimed: the canvas needs the file it names, and nothing else removes it.
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const { attachments, claimedPaths } = yield* AttachmentClaims.claimPendingAttachments({
          threadId: projectId,
          attachments: [
            {
              type: "file",
              id: ChatAttachmentId.make(attachmentId),
              name: file.name,
              mimeType: file.mimeType,
              sizeBytes: file.sizeBytes,
            },
          ],
        }).pipe(Effect.mapError(fail));
        const [claimed] = attachments;
        // An id that was already claimed belongs to a thread or to another design.
        const [stored] = claimedPaths;
        if (claimed === undefined || stored === undefined) {
          return yield* new DesignError({ message: "Upload the file again to add it." });
        }
        const html =
          HTML_FILE.test(file.name) && file.sizeBytes <= HtmlRender.MAX_PAGE_BYTES
            ? yield* fileSystem.readFileString(stored).pipe(
                Effect.flatMap(htmlRender.importDesign),
                // What cannot be a design is still a file, as it was given.
                Effect.orElseSucceed(() => undefined),
              )
            : undefined;
        if (html !== undefined) {
          const width = DESIGN_DEVICES.desktop;
          return yield* htmlRender
            .publishDesign(
              // The page is from outside, so no file of this machine is read for it.
              { html, owner: projectId, width, localImages: "ready", measure: false },
              (page) =>
                canvas.save({
                  projectId,
                  page: pageId,
                  title: file.name.replace(HTML_FILE, "").slice(0, TITLE_LENGTH).trim() || "HTML",
                  width,
                  height: blankHeight(width),
                  attachmentId: page.attachmentId,
                  at: { x, y },
                  drawnBy: null,
                }),
            )
            .pipe(
              Effect.mapError((error) => (error._tag === "DesignError" ? error : fail(error))),
              Effect.ensuring(AttachmentClaims.releaseClaimedAttachments(claimedPaths)),
            );
        }
        return yield* canvas
          .save({
            projectId,
            page: pageId,
            title: file.name.slice(0, TITLE_LENGTH).trim(),
            ...designFileSize(file),
            attachmentId: claimed.id,
            file,
            at: { x, y },
            drawnBy: null,
          })
          .pipe(Effect.onError(() => AttachmentClaims.releaseClaimedAttachments(claimedPaths)));
      }),
    ).pipe(Effect.provideContext(services));
  });

  const addLocalFile = Effect.fn("DesignPages.addLocalFile")(function* (
    input: Parameters<DesignPages["Service"]["addLocalFile"]>[0],
  ) {
    yield* removeOrphans;
    const { path: requested, ...placement } = input;
    const unreadable = (cause?: unknown) =>
      new DesignError({
        message: `Could not read ${requested}. Pass the absolute path of a file.`,
        cause,
      });
    const source = yield* fileSystem.realPath(requested).pipe(Effect.mapError(unreadable));
    const info = yield* fileSystem.stat(source).pipe(Effect.mapError(unreadable));
    const sizeBytes = Number(info.size);
    if (
      info.type !== "File" ||
      !path.isAbsolute(requested) ||
      (yield* isServerInternalPath(source))
    ) {
      return yield* unreadable();
    }
    if (sizeBytes === 0 || sizeBytes > DESIGN_FILE_MAX_BYTES) {
      return yield* new DesignError({
        message: `A file on the canvas can be up to ${DESIGN_FILE_MAX_BYTES / (1024 * 1024)} MB, and not empty.`,
      });
    }
    const name = path.basename(requested);
    const extension = attachmentFileExtension(name);
    const attachmentId = createAttachmentId(input.projectId, extension);
    const stored =
      attachmentId === null
        ? null
        : resolveAttachmentRelativePath({
            attachmentsDir: config.attachmentsDir,
            relativePath: `${attachmentId}${extension}`,
          });
    if (attachmentId === null || stored === null) return yield* unreadable();
    const size =
      extension === ".svg"
        ? yield* fileSystem.readFileString(source).pipe(
            Effect.map(svgSize),
            Effect.orElseSucceed(() => null),
          )
        : yield* readImageDimensionsFromHeader(source);
    const file: DesignFile = {
      name: name.slice(-255),
      mimeType: Option.getOrElse(Mime.getType(name), () => "application/octet-stream"),
      sizeBytes,
      width: size?.width ?? null,
      height: size?.height ?? null,
    };
    return yield* Effect.uninterruptible(
      fileSystem.copyFile(source, stored).pipe(
        Effect.mapError(unreadable),
        Effect.andThen(documents.ensure(stored)),
        Effect.andThen(canvas.save({ ...placement, ...designFileSize(file), attachmentId, file })),
        Effect.onError(() => removeAttachmentFiles(fileSystem, stored).pipe(Effect.ignore)),
      ),
    );
  });

  // Agents edit these copies, so each read gets its own; they go when the server stops.
  const copiesDirectory = yield* Effect.cached(
    fileSystem
      .makeTempDirectoryScoped({ prefix: "t3-design-files-" })
      .pipe(Effect.provideService(Scope.Scope, yield* Effect.scope)),
  );

  const openFile = Effect.fn("DesignPages.openFile")(
    function* (design: Design, { asFile }: { readonly asFile: boolean }) {
      const { file } = design;
      const attachmentId = design.revisions[0]?.attachmentId;
      const stored = attachmentId === undefined ? null : storagePath(attachmentId);
      if (file === null || stored === null) {
        return yield* new DesignError({ message: "The file is missing.", designId: design.id });
      }
      const picture =
        VIEWABLE_IMAGES.has(file.mimeType) && file.sizeBytes <= MAX_VIEWABLE_BYTES
          ? {
              mimeType: file.mimeType,
              data: Buffer.from(yield* fileSystem.readFile(stored)).toString("base64"),
            }
          : undefined;
      const textPath = TEXT_FILE.test(path.extname(stored)) ? stored : extractedTextPath(stored);
      const text = (yield* fileSystem.exists(textPath))
        ? (yield* fileSystem.readFileString(textPath)).slice(0, MAX_TEXT_LENGTH)
        : undefined;
      const copy = asFile
        ? path.join(
            yield* copiesDirectory.pipe(
              Effect.flatMap((directory) => fileSystem.makeTempDirectory({ directory })),
            ),
            path.basename(file.name),
          )
        : undefined;
      if (copy !== undefined) yield* fileSystem.copyFile(stored, copy);
      return {
        ...(copy === undefined ? {} : { path: copy }),
        ...(text === undefined ? {} : { text }),
        ...(picture === undefined ? {} : { picture }),
      } satisfies OpenedDesignFile;
    },
    Effect.mapError((error) => (error._tag === "DesignError" ? error : fail(error))),
  );

  const inlineFiles = Effect.fn("DesignPages.inlineFiles")(function* (html: string) {
    const references = html.match(CANVAS_FILE) ?? [];
    let pageBytes = Buffer.byteLength(html);
    const inlined = new Map<string, string>();
    for (const url of new Set(references)) {
      const id = DesignId.make(url.slice(designPageUrl("").length));
      const { design } = yield* canvas.get(id);
      const { file } = design;
      const attachmentId = design.revisions[0]?.attachmentId;
      const stored = attachmentId === undefined ? null : storagePath(attachmentId);
      // A link to a drawn design stays as it is; only files have something to show.
      if (file === null) continue;
      const uses = references.filter((reference) => reference === url).length;
      pageBytes += uses * Math.ceil(file.sizeBytes / 3) * 4;
      if (stored === null || pageBytes > HtmlRender.MAX_PAGE_BYTES) {
        return yield* new DesignError({
          message: `"${design.title}" (${url}) is missing or makes the page too large. Use a smaller copy of it, or name it once in the CSS.`,
          designId: id,
        });
      }
      const mimeType = MIME_TYPE.test(file.mimeType) ? file.mimeType : "application/octet-stream";
      const bytes = yield* fileSystem.readFile(stored).pipe(Effect.mapError(fail));
      inlined.set(url, `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`);
    }
    return inlined.size === 0 ? html : html.replace(CANVAS_FILE, (url) => inlined.get(url) ?? url);
  });

  return DesignPages.of({
    create,
    capture,
    copy,
    edit,
    image,
    addFile,
    addLocalFile,
    openFile,
    inlineFiles,
  });
});

export const layer = Layer.effect(DesignPages, make);
