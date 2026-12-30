import {
  CanvasPageId,
  DesignId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  CanvasPage,
  type CanvasPageAddInput,
  type CanvasPageChange,
  Design,
  DESIGN_MAX_ASSIGNED,
  DESIGN_MAX_PAGES,
  DesignAgent,
  type DesignAssignInput,
  type DesignCanvas,
  type DesignChange,
  DesignError,
  DesignFile,
  DesignRevision,
  DesignTokens,
  type DesignUpdateResult,
} from "@t3tools/contracts/design";
import { designHeight, mergeDesignTokens, placeDesign } from "@t3tools/shared/design";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";

/**
 * On all pages of a project together, as a client gets all of them with each change. Enough for a
 * long exploration; stops a looping agent from filling the canvas.
 */
const MAX_DESIGNS = 500;
/** What a canvas lists of each design. Older revisions stay saved. */
const LISTED_REVISIONS = 20;

const PAGE_ID_PREFIX = "canvas-page:";
const FIRST_PAGE_NAME = "Page 1";
/** The page every project starts with. It is stored with the first change to the canvas. */
const firstPageId = (projectId: ProjectId) => CanvasPageId.make(`${PAGE_ID_PREFIX}${projectId}`);

interface SaveDesignInput {
  readonly projectId: ProjectId;
  /**
   * A page's id or name; a name no page has adds one. A new design otherwise goes where its thread
   * last worked, or on the first page.
   */
  readonly page?: string | undefined;
  /** Adds a revision to this design instead of a new design. */
  readonly id?: DesignId | undefined;
  readonly title: string;
  readonly group?: string | undefined;
  readonly width: number;
  readonly height: number;
  readonly attachmentId: string;
  /** Who drew it; null when the user added the page. */
  readonly drawnBy: { readonly threadId: ThreadId; readonly model: string | null } | null;
  readonly capture?: { readonly url: string; readonly tokens: DesignTokens } | undefined;
  readonly file?: DesignFile | undefined;
  /** Where a new design goes, instead of the next free place. */
  readonly at?: { readonly x: number; readonly y: number } | undefined;
}

export class DesignCanvasService extends Context.Service<
  DesignCanvasService,
  {
    /** The project whose canvas a thread draws on. */
    readonly projectOf: (threadId: ThreadId) => Effect.Effect<ProjectId, DesignError>;
    readonly list: (projectId: ProjectId) => Effect.Effect<DesignCanvas, DesignError>;
    readonly subscribe: (projectId: ProjectId) => Stream.Stream<DesignCanvas, DesignError>;
    /** A design on any project's canvas, so another project can build it. */
    readonly get: (
      id: DesignId,
    ) => Effect.Effect<{ readonly projectId: ProjectId; readonly design: Design }, DesignError>;
    readonly save: (input: SaveDesignInput) => Effect.Effect<Design, DesignError>;
    readonly update: (
      projectId: ProjectId,
      edits: {
        readonly changes?: ReadonlyArray<DesignChange> | undefined;
        readonly pages?: ReadonlyArray<CanvasPageChange> | undefined;
      },
    ) => Effect.Effect<DesignUpdateResult, DesignError>;
    /** Adds an empty page at the end, or a copy of a page right after it. */
    readonly addPage: (input: CanvasPageAddInput) => Effect.Effect<CanvasPage, DesignError>;
    /** Says what a thread works on. The thread may start after this, so it need not exist yet. */
    readonly assign: (input: DesignAssignInput) => Effect.Effect<void, DesignError>;
    /** Drops the canvases of deleted projects and returns the page files they leave. */
    readonly forgetDeletedProjects: Effect.Effect<ReadonlyArray<string>, DesignError>;
  }
>()("t3/designCanvas/DesignCanvasService") {}

const Row = Schema.Struct({
  ...Design.fields,
  starred: Schema.BooleanFromBit,
  file: Schema.NullOr(Schema.fromJsonString(DesignFile)),
  revisions: Schema.fromJsonString(Schema.Array(DesignRevision)),
  projectId: Schema.String,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const decodeAgents = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...DesignAgent.fields,
      designIds: Schema.fromJsonString(DesignAgent.fields.designIds),
    }),
  ),
);
const decodePages = Schema.decodeUnknownEffect(Schema.Array(CanvasPage));
const FileJson = Schema.fromJsonString(DesignFile);
const encodeFile = Schema.encodeEffect(FileJson);
const decodePlaced = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: DesignId,
      pageId: CanvasPageId,
      group: Schema.NullOr(Schema.String),
      x: Schema.Int,
      y: Schema.Int,
      width: Schema.Int,
      height: Schema.Int,
      file: Schema.NullOr(FileJson),
    }),
  ),
);
const TokensJson = Schema.fromJsonString(DesignTokens);
const decodeTokens = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ tokens: TokensJson })),
);
const encodeTokens = Schema.encodeEffect(TokensJson);

const fail = (message: string, extra?: { designId?: DesignId; cause?: unknown }) =>
  new DesignError({ message, ...extra });

const notOnCanvas = (id: DesignId) =>
  fail(`No design ${id} is on this project's canvas. Call design_list for the ids.`, {
    designId: id,
  });

const noPage = (id: string) =>
  fail(`There is no page ${id} on this project's canvas. Call design_list for the pages.`);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<ProjectId>();

  const orFail =
    (message: string) =>
    <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError((cause) =>
          cause._tag === "DesignError"
            ? (cause as unknown as DesignError)
            : fail(message, { cause }),
        ),
      );

  const projectOf = Effect.fn("DesignCanvasService.projectOf")(function* (threadId: ThreadId) {
    const [thread] = yield* sql<{ readonly projectId: ProjectId }>`
      SELECT project_id AS "projectId" FROM orchestration_v2_projection_threads
      WHERE thread_id = ${threadId} AND deleted_at IS NULL
    `;
    return thread?.projectId ?? (yield* fail("This thread is in no project, so it has no canvas."));
  }, orFail("Could not find the project's design canvas."));

  // A deleted page keeps its designs, so restoring it brings them back.
  const livePageIds = sql`SELECT page_id FROM canvas_pages WHERE deleted_at IS NULL`;

  const readPages = Effect.fnUntraced(function* (projectId: ProjectId) {
    const pages = yield* sql`
      SELECT page_id AS id, name, updated_at AS "updatedAt" FROM canvas_pages
      WHERE project_id = ${projectId} AND deleted_at IS NULL
      ORDER BY position, created_at, page_id
    `.pipe(Effect.flatMap(decodePages));
    return pages.length > 0
      ? pages
      : [
          {
            id: firstPageId(projectId),
            name: FIRST_PAGE_NAME,
            updatedAt: DateTime.formatIso(DateTime.makeUnsafe(0)),
          },
        ];
  });

  const insertPage = (input: {
    readonly projectId: ProjectId;
    readonly id: CanvasPageId;
    readonly name: string;
    readonly position: number;
    readonly now: string;
  }) => sql`
    INSERT INTO canvas_pages (page_id, project_id, name, position, created_at, updated_at)
    VALUES (${input.id}, ${input.projectId}, ${input.name}, ${input.position}, ${input.now}, ${input.now})
    ON CONFLICT (page_id) DO NOTHING
  `;

  /** The pages, once the one every project starts with is stored. Runs inside each write. */
  const storedPages = Effect.fnUntraced(function* (projectId: ProjectId, now: string) {
    const pages = yield* readPages(projectId);
    const [first] = pages;
    if (first !== undefined && first.id === firstPageId(projectId)) {
      yield* insertPage({ projectId, id: first.id, name: first.name, position: 0, now });
    }
    return pages;
  });

  const appendPage = Effect.fnUntraced(function* (input: {
    readonly projectId: ProjectId;
    readonly name: string;
    readonly pages: ReadonlyArray<CanvasPage>;
    readonly now: string;
  }) {
    if (input.pages.length >= DESIGN_MAX_PAGES) {
      return yield* fail(`This canvas already has ${DESIGN_MAX_PAGES} pages.`);
    }
    const id = CanvasPageId.make(`${PAGE_ID_PREFIX}${yield* random.uuidV4()}`);
    const { projectId, name, now } = input;
    yield* insertPage({ projectId, id, name, position: input.pages.length, now });
    yield* orderPages([...input.pages.map((page) => page.id), id]);
    return { id, name, updatedAt: now } satisfies CanvasPage;
  });

  const orderPages = (ids: ReadonlyArray<CanvasPageId>) =>
    Effect.forEach(
      ids,
      (id, position) => sql`UPDATE canvas_pages SET position = ${position} WHERE page_id = ${id}`,
      { discard: true },
    );

  /** Where everything on the project's pages sits, to place something new beside it. */
  const placedDesigns = (projectId: ProjectId) =>
    sql`
      SELECT designs.design_id AS id, page_id AS "pageId", group_name AS "group", x, y, width,
        shown.height, file
      FROM designs
      JOIN design_revisions AS shown USING (design_id, revision)
      WHERE designs.project_id = ${projectId} AND deleted_at IS NULL
        AND page_id IN (${livePageIds})
    `.pipe(
      Effect.flatMap(decodePlaced),
      Effect.map((placed) => placed.map((design) => ({ ...design, height: designHeight(design) }))),
    );

  const tooManyDesigns = () =>
    fail(
      `A project's canvas holds up to ${MAX_DESIGNS} designs and files. Update a design by its id, or ask the user which to delete.`,
    );

  const readDesigns = (where: Statement.Fragment) =>
    sql`
      SELECT
        design_id AS "id", project_id AS "projectId", page_id AS "pageId", file, title, group_name AS "group", x, y, width,
        starred, captured_from AS "capturedFrom", revision, created_at AS "createdAt", updated_at AS "updatedAt",
        (
          SELECT json_group_array(json_object(
            'revision', listed.revision, 'attachmentId', listed.attachment_id,
            'height', listed.height, 'threadId', listed.thread_id, 'model', listed.model, 'createdAt', listed.created_at
          ))
          FROM (
            SELECT * FROM design_revisions AS saved
            WHERE saved.design_id = designs.design_id
              AND (
                saved.revision = designs.revision
                OR saved.revision > (
                  SELECT MAX(revision) FROM design_revisions
                  WHERE design_id = designs.design_id
                ) - ${LISTED_REVISIONS}
              )
            ORDER BY saved.revision DESC
          ) AS listed
        ) AS "revisions"
      FROM designs
      WHERE ${where} AND deleted_at IS NULL AND page_id IN (${livePageIds})
        AND NOT EXISTS (
          SELECT 1 FROM projection_projects AS project
          WHERE project.project_id = designs.project_id AND project.deleted_at IS NOT NULL
        )
      ORDER BY created_at, design_id
    `.pipe(Effect.flatMap(decodeRows));

  const list = Effect.fn("DesignCanvasService.list")(
    function* (projectId: ProjectId) {
      const rows = yield* readDesigns(sql`project_id = ${projectId}`);
      const pages = yield* readPages(projectId);
      const agents = yield* sql`
        SELECT thread_id AS "threadId", page_id AS "pageId", design_ids AS "designIds", created_at AS "createdAt"
        FROM design_agents WHERE project_id = ${projectId} ORDER BY created_at, thread_id
      `.pipe(Effect.flatMap(decodeAgents));
      const captures = yield* sql`
        SELECT capture_tokens AS tokens FROM designs
        WHERE project_id = ${projectId} AND deleted_at IS NULL AND capture_tokens IS NOT NULL
          AND page_id IN (${livePageIds})
      `.pipe(Effect.flatMap(decodeTokens));
      const pageOf = new Map(rows.map(({ id, pageId }) => [id, pageId] as const));
      return {
        projectId,
        pages,
        designs: rows.map(({ projectId: _projectId, ...design }) => design),
        // An agent whose only designs were deleted has not moved on to the whole page.
        agents: agents.flatMap((agent) => {
          const designIds = agent.designIds.filter((id) => pageOf.has(id));
          const [latest] = designIds.slice(-1);
          const pageId = latest === undefined ? agent.pageId : pageOf.get(latest);
          return (designIds.length === 0 && agent.designIds.length > 0) ||
            pageId === undefined ||
            !pages.some(({ id }) => id === pageId)
            ? []
            : [{ ...agent, pageId, designIds }];
        }),
        system: mergeDesignTokens(captures.map(({ tokens }) => tokens)),
      } satisfies DesignCanvas;
    },
    NodeSqliteClient.readOnly,
    orFail("Could not read the design canvas."),
  );

  const subscribe: DesignCanvasService["Service"]["subscribe"] = (projectId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so a change between the two is not lost.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list(projectId)),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((changed) => changed === projectId),
            // Each change sends the whole canvas, so a slow client needs only the newest.
            Stream.buffer({ capacity: 1, strategy: "sliding" }),
            Stream.mapEffect(() => list(projectId)),
          ),
        );
      }),
    );

  const get = Effect.fn("DesignCanvasService.get")(function* (id: DesignId) {
    const [row] = yield* readDesigns(sql`design_id = ${id}`).pipe(
      NodeSqliteClient.readOnly,
      orFail("Could not read the design."),
    );
    if (row === undefined) return yield* fail(`There is no design ${id}.`, { designId: id });
    const { projectId, ...design } = row;
    return { projectId: projectId as ProjectId, design };
  });

  const writeAgent = (input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly pageId: CanvasPageId;
    readonly designIds: ReadonlyArray<DesignId>;
    readonly now: string;
  }) => sql`
    INSERT INTO design_agents (thread_id, project_id, page_id, design_ids, created_at)
    VALUES (
      ${input.threadId}, ${input.projectId}, ${input.pageId},
      ${JSON.stringify(input.designIds.slice(-DESIGN_MAX_ASSIGNED))}, ${input.now}
    )
    ON CONFLICT (thread_id) DO UPDATE SET
      project_id = excluded.project_id, page_id = excluded.page_id,
      design_ids = excluded.design_ids
  `;

  const assign = Effect.fn("DesignCanvasService.assign")(function* (input: DesignAssignInput) {
    const { designIds, pageId, projectId, threadId } = input;
    const now = DateTime.formatIso(yield* DateTime.now);
    return yield* (
      designIds === null
        ? sql`DELETE FROM design_agents WHERE thread_id = ${threadId} AND project_id = ${projectId}`
        : writeAgent({ projectId, threadId, pageId, designIds, now })
    ).pipe(
      orFail("Could not update the canvas's agents."),
      Effect.andThen(PubSub.publish(changes, projectId)),
      Effect.asVoid,
      Effect.uninterruptible,
    );
  });

  const deletedProjects = sql`
    SELECT project_id FROM projection_projects WHERE deleted_at IS NOT NULL
  `;
  const forgetDeletedProjects = sql
    .withTransaction(
      Effect.gen(function* () {
        const pages = yield* sql<{ readonly id: string }>`
          DELETE FROM design_revisions
          WHERE design_id IN (SELECT design_id FROM designs WHERE project_id IN (${deletedProjects}))
          RETURNING attachment_id AS id
        `;
        yield* sql`DELETE FROM designs WHERE project_id IN (${deletedProjects})`;
        yield* sql`DELETE FROM design_agents WHERE project_id IN (${deletedProjects})`;
        yield* sql`DELETE FROM canvas_pages WHERE project_id IN (${deletedProjects})`;
        return pages.map(({ id }) => id);
      }),
    )
    .pipe(
      orFail("Could not remove the design canvas."),
      Effect.withSpan("DesignCanvasService.forgetDeletedProjects"),
    );

  const save = Effect.fn("DesignCanvasService.save")(function* (input: SaveDesignInput) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const { drawnBy, projectId } = input;
    const tokens =
      input.capture === undefined
        ? null
        : yield* encodeTokens(input.capture.tokens).pipe(orFail("Could not save the design."));
    const file =
      input.file === undefined
        ? null
        : yield* encodeFile(input.file).pipe(orFail("Could not save the file."));
    const write = Effect.gen(function* () {
      const pages = yield* storedPages(projectId, now);
      const [agent] =
        drawnBy === null
          ? []
          : yield* sql`
              SELECT thread_id AS "threadId", page_id AS "pageId", design_ids AS "designIds",
                created_at AS "createdAt"
              FROM design_agents
              WHERE thread_id = ${drawnBy.threadId} AND project_id = ${projectId}
            `.pipe(Effect.flatMap(decodeAgents));
      const { page } = input;
      const named =
        page === undefined
          ? undefined
          : (pages.find(({ id }) => id === page) ??
            pages.find(({ name }) => name.toLowerCase() === page.toLowerCase()) ??
            (page.startsWith(PAGE_ID_PREFIX)
              ? yield* noPage(page)
              : yield* appendPage({ projectId, name: page, pages, now })));
      const id = input.id ?? DesignId.make(`design:${yield* random.uuidV4()}`);
      let revision = 1;
      if (input.id === undefined) {
        const existing = yield* placedDesigns(projectId);
        if (existing.length >= MAX_DESIGNS) return yield* tooManyDesigns();
        const target = named ?? pages.find(({ id }) => id === agent?.pageId) ?? pages[0]!;
        const group = input.group ?? null;
        const { x, y } =
          input.at ??
          placeDesign(
            existing.filter(({ pageId }) => pageId === target.id),
            group,
            input,
          );
        yield* sql`
          INSERT INTO designs
            (design_id, project_id, page_id, title, group_name, x, y, width, captured_from,
              capture_tokens, file, revision, created_at, updated_at)
          VALUES
            (${id}, ${projectId}, ${target.id}, ${input.title}, ${group}, ${x}, ${y},
              ${input.width}, ${input.capture?.url ?? null}, ${tokens}, ${file}, 1, ${now}, ${now})
        `;
      } else {
        const latest = yield* sql<{ readonly revision: number }>`
          SELECT MAX(design_revisions.revision) AS revision
          FROM designs JOIN design_revisions USING (design_id)
          WHERE design_id = ${id} AND designs.project_id = ${projectId} AND deleted_at IS NULL
            AND file IS NULL AND page_id IN (${livePageIds})
          GROUP BY design_id
        `;
        if (latest[0] === undefined) return yield* notOnCanvas(id);
        revision = latest[0].revision + 1;
        yield* sql`
          UPDATE designs
          SET title = ${input.title}, group_name = COALESCE(${input.group ?? null}, group_name),
            page_id = COALESCE(${named?.id ?? null}, page_id), width = ${input.width}, revision = ${revision}, updated_at = ${now}
          WHERE design_id = ${id}
        `;
      }
      yield* sql`
        INSERT INTO design_revisions
          (design_id, revision, thread_id, attachment_id, height, model, created_at)
        VALUES
          (${id}, ${revision}, ${drawnBy?.threadId ?? null}, ${input.attachmentId}, ${input.height},
            ${drawnBy?.model ?? null}, ${now})
      `;
      const [saved] = yield* readDesigns(sql`design_id = ${id}`);
      if (saved === undefined) return yield* notOnCanvas(id);
      const { projectId: _projectId, ...design } = saved;
      if (drawnBy !== null) {
        const known = agent?.designIds ?? [];
        yield* writeAgent({
          projectId,
          threadId: drawnBy.threadId,
          pageId: design.pageId,
          designIds: [...known.filter((other) => other !== id), id],
          now,
        });
      }
      return design;
    });
    // Uninterruptible so a cancelled request cannot commit without telling subscribers.
    return yield* sql.withTransaction(write).pipe(
      orFail("Could not save the design."),
      Effect.tap(() => PubSub.publish(changes, projectId)),
      Effect.uninterruptible,
    );
  });

  const update = Effect.fn("DesignCanvasService.update")(function* (
    projectId: ProjectId,
    edits: Parameters<DesignCanvasService["Service"]["update"]>[1],
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const write = Effect.gen(function* () {
      let pages = yield* storedPages(projectId, now);
      for (const edit of edits.pages ?? []) {
        const updated = yield* sql`
          UPDATE canvas_pages SET ${sql.update({
            ...(edit.name === undefined ? {} : { name: edit.name }),
            ...(edit.deleted === undefined ? {} : { deleted_at: edit.deleted ? now : null }),
            updated_at: now,
          })}
          WHERE page_id = ${edit.id} AND project_id = ${projectId}
          RETURNING page_id
        `;
        if (updated.length === 0) return yield* noPage(edit.id);
        if (edit.deleted === true && !pages.some(({ id }) => id !== edit.id)) {
          return yield* fail("A canvas keeps at least one page.");
        }
        pages = yield* readPages(projectId);
        if (edit.position !== undefined) {
          const others = pages.flatMap(({ id }) => (id === edit.id ? [] : [id]));
          yield* orderPages(others.toSpliced(edit.position, 0, edit.id));
          pages = yield* readPages(projectId);
        }
      }
      type Placed = Effect.Success<ReturnType<typeof placedDesigns>>;
      let placed: Placed | null = null;
      for (const edit of edits.changes ?? []) {
        const { id, pageId } = edit;
        if (pageId !== undefined && !pages.some((page) => page.id === pageId)) {
          return yield* noPage(pageId);
        }
        if (edit.revision !== undefined) {
          const saved = yield* sql`
            SELECT 1 FROM design_revisions JOIN designs USING (design_id)
            WHERE design_id = ${id} AND project_id = ${projectId}
              AND design_revisions.revision = ${edit.revision}
          `;
          if (saved.length === 0) {
            return yield* fail(`Design ${id} has no revision ${edit.revision}.`, { designId: id });
          }
        }
        let spot: { readonly x?: number; readonly y?: number } = {};
        if (pageId !== undefined && edit.x === undefined && edit.y === undefined) {
          placed ??= yield* placedDesigns(projectId);
          const moved: Placed[number] | undefined = placed.find((design) => design.id === id);
          if (moved !== undefined && moved.pageId !== pageId) {
            const group = edit.group === undefined ? moved.group : edit.group;
            const to = placeDesign(
              placed.filter((design) => design.pageId === pageId),
              group,
              moved,
            );
            spot = to;
            placed = placed.map((design): Placed[number] =>
              design === moved ? { ...design, ...to, group, pageId } : design,
            );
          }
        }
        const fields = {
          ...(pageId === undefined ? {} : { page_id: pageId }),
          ...spot,
          ...(edit.title === undefined ? {} : { title: edit.title }),
          ...(edit.group === undefined ? {} : { group_name: edit.group }),
          ...(edit.x === undefined ? {} : { x: edit.x }),
          ...(edit.y === undefined ? {} : { y: edit.y }),
          ...(edit.width === undefined ? {} : { width: edit.width }),
          ...(edit.starred === undefined ? {} : { starred: edit.starred ? 1 : 0 }),
          ...(edit.revision === undefined ? {} : { revision: edit.revision }),
          ...(edit.deleted === undefined ? {} : { deleted_at: edit.deleted ? now : null }),
          updated_at: now,
        };
        const updated = yield* sql`
          UPDATE designs SET ${sql.update(fields)}
          WHERE design_id = ${id} AND project_id = ${projectId}
          RETURNING design_id
        `;
        if (updated.length === 0) return yield* notOnCanvas(id);
      }
      return { updatedAt: now };
    });
    return yield* sql.withTransaction(write).pipe(
      orFail("Could not update the design canvas."),
      Effect.tap(() => PubSub.publish(changes, projectId)),
      Effect.uninterruptible,
    );
  });

  const addPage = Effect.fn("DesignCanvasService.addPage")(function* (input: CanvasPageAddInput) {
    const { copyOf, name, projectId } = input;
    const now = DateTime.formatIso(yield* DateTime.now);
    const write = Effect.gen(function* () {
      const pages = yield* storedPages(projectId, now);
      const page = yield* appendPage({ projectId, name, pages, now });
      if (copyOf === undefined) return page;
      const source = pages.findIndex(({ id }) => id === copyOf);
      if (source === -1) return yield* noPage(copyOf);
      yield* orderPages(pages.map(({ id }) => id).toSpliced(source + 1, 0, page.id));
      const existing = yield* placedDesigns(projectId);
      const copied = existing.filter(({ pageId }) => pageId === copyOf);
      if (existing.length + copied.length > MAX_DESIGNS) return yield* tooManyDesigns();
      // The copies share the saved page files, which stay until the project itself is deleted.
      for (const { id } of copied) {
        const copy = DesignId.make(`design:${yield* random.uuidV4()}`);
        yield* sql`
          INSERT INTO design_revisions
            (design_id, revision, thread_id, attachment_id, height, model, created_at)
          SELECT ${copy}, 1, shown.thread_id, shown.attachment_id, shown.height, shown.model, ${now}
          FROM designs JOIN design_revisions AS shown USING (design_id, revision)
          WHERE designs.design_id = ${id}
        `;
        yield* sql`
          INSERT INTO designs
            (design_id, project_id, page_id, title, group_name, x, y, width, starred,
              captured_from, file, revision, created_at, updated_at)
          SELECT ${copy}, project_id, ${page.id}, title, group_name, x, y, width, starred,
            captured_from, file, 1, created_at, ${now}
          FROM designs WHERE design_id = ${id}
        `;
      }
      return page;
    });
    return yield* sql.withTransaction(write).pipe(
      orFail("Could not add the page."),
      Effect.tap(() => PubSub.publish(changes, projectId)),
      Effect.uninterruptible,
    );
  });

  return DesignCanvasService.of({
    projectOf,
    list,
    subscribe,
    get,
    save,
    update,
    addPage,
    assign,
    forgetDeletedProjects,
  });
});

export const layer = Layer.effect(DesignCanvasService, make);
