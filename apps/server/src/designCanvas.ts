import { DesignId, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  Design,
  DESIGN_MAX_ASSIGNED,
  DesignAgent,
  type DesignAssignInput,
  type DesignCanvas,
  type DesignChange,
  DesignError,
  DesignRevision,
  DesignTokens,
  type DesignUpdateResult,
} from "@t3tools/contracts/design";
import { mergeDesignTokens, placeDesign } from "@t3tools/shared/design";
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

/** Enough for a long exploration; stops a looping agent from filling the canvas. */
const MAX_DESIGNS = 200;
/** What a canvas lists of each design. Older revisions stay saved. */
const LISTED_REVISIONS = 20;

interface SaveDesignInput {
  readonly projectId: ProjectId;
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
      changes: ReadonlyArray<DesignChange>,
    ) => Effect.Effect<DesignUpdateResult, DesignError>;
    /** Says what a thread works on. The thread may start after this, so it need not exist yet. */
    readonly assign: (input: DesignAssignInput) => Effect.Effect<void, DesignError>;
    /** Drops the canvases of deleted projects and returns the page files they leave. */
    readonly forgetDeletedProjects: Effect.Effect<ReadonlyArray<string>, DesignError>;
  }
>()("t3/designCanvas/DesignCanvasService") {}

const Row = Schema.Struct({
  ...Design.fields,
  starred: Schema.BooleanFromBit,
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
const TokensJson = Schema.fromJsonString(DesignTokens);
const decodeIds = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ designIds: Schema.fromJsonString(DesignAgent.fields.designIds) })),
);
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

  const readDesigns = (where: Statement.Fragment) =>
    sql`
      SELECT
        design_id AS "id", project_id AS "projectId", title, group_name AS "group", x, y, width,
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
      WHERE ${where} AND deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM projection_projects AS project
          WHERE project.project_id = designs.project_id AND project.deleted_at IS NOT NULL
        )
      ORDER BY created_at, design_id
    `.pipe(Effect.flatMap(decodeRows));

  const list = Effect.fn("DesignCanvasService.list")(
    function* (projectId: ProjectId) {
      const rows = yield* readDesigns(sql`project_id = ${projectId}`);
      const agents = yield* sql`
        SELECT thread_id AS "threadId", design_ids AS "designIds", created_at AS "createdAt"
        FROM design_agents WHERE project_id = ${projectId} ORDER BY created_at, thread_id
      `.pipe(Effect.flatMap(decodeAgents));
      const captures = yield* sql`
        SELECT capture_tokens AS tokens FROM designs
        WHERE project_id = ${projectId} AND deleted_at IS NULL AND capture_tokens IS NOT NULL
      `.pipe(Effect.flatMap(decodeTokens));
      const shown = new Set<string>(rows.map(({ id }) => id));
      return {
        projectId,
        designs: rows.map(({ projectId: _projectId, ...design }) => design),
        // An agent whose only designs were deleted has not moved on to the whole canvas.
        agents: agents.flatMap((agent) => {
          const designIds = agent.designIds.filter((id) => shown.has(id));
          return designIds.length === 0 && agent.designIds.length > 0
            ? []
            : [{ ...agent, designIds }];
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
    readonly designIds: ReadonlyArray<DesignId>;
    readonly now: string;
  }) => sql`
    INSERT INTO design_agents (thread_id, project_id, design_ids, created_at)
    VALUES (
      ${input.threadId}, ${input.projectId},
      ${JSON.stringify(input.designIds.slice(-DESIGN_MAX_ASSIGNED))}, ${input.now}
    )
    ON CONFLICT (thread_id) DO UPDATE SET
      project_id = excluded.project_id, design_ids = excluded.design_ids
  `;

  const assign = Effect.fn("DesignCanvasService.assign")(function* (input: DesignAssignInput) {
    const { designIds, projectId, threadId } = input;
    const now = DateTime.formatIso(yield* DateTime.now);
    return yield* (
      designIds === null
        ? sql`DELETE FROM design_agents WHERE thread_id = ${threadId} AND project_id = ${projectId}`
        : writeAgent({ projectId, threadId, designIds, now })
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
    const write = Effect.gen(function* () {
      const id = input.id ?? DesignId.make(`design:${yield* random.uuidV4()}`);
      let revision = 1;
      if (input.id === undefined) {
        const existing = yield* sql<{
          readonly group: string | null;
          readonly x: number;
          readonly y: number;
          readonly width: number;
          readonly height: number;
        }>`
          SELECT group_name AS "group", x, y, width, shown.height
          FROM designs
          JOIN design_revisions AS shown USING (design_id, revision)
          WHERE designs.project_id = ${projectId} AND deleted_at IS NULL
        `;
        if (existing.length >= MAX_DESIGNS) {
          return yield* fail(
            `There are already ${MAX_DESIGNS} designs on this canvas. Update one by its id, or ask the user which to delete.`,
          );
        }
        const group = input.group ?? null;
        const { x, y } = placeDesign(existing, group, input);
        yield* sql`
          INSERT INTO designs
            (design_id, project_id, title, group_name, x, y, width, captured_from, capture_tokens,
              revision, created_at, updated_at)
          VALUES
            (${id}, ${projectId}, ${input.title}, ${group}, ${x}, ${y}, ${input.width},
              ${input.capture?.url ?? null}, ${tokens}, 1, ${now}, ${now})
        `;
      } else {
        const latest = yield* sql<{ readonly revision: number }>`
          SELECT MAX(design_revisions.revision) AS revision
          FROM designs JOIN design_revisions USING (design_id)
          WHERE design_id = ${id} AND designs.project_id = ${projectId} AND deleted_at IS NULL
          GROUP BY design_id
        `;
        if (latest[0] === undefined) return yield* notOnCanvas(id);
        revision = latest[0].revision + 1;
        yield* sql`
          UPDATE designs
          SET title = ${input.title}, group_name = COALESCE(${input.group ?? null}, group_name),
            width = ${input.width}, revision = ${revision}, updated_at = ${now}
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
      if (drawnBy !== null) {
        const [agent] = yield* sql`
          SELECT design_ids AS "designIds" FROM design_agents
          WHERE thread_id = ${drawnBy.threadId} AND project_id = ${projectId}
        `.pipe(Effect.flatMap(decodeIds));
        const known = agent?.designIds ?? [];
        yield* writeAgent({
          projectId,
          threadId: drawnBy.threadId,
          designIds: [...known.filter((other) => other !== id), id],
          now,
        });
      }
      const [saved] = yield* readDesigns(sql`design_id = ${id}`);
      if (saved === undefined) return yield* notOnCanvas(id);
      const { projectId: _projectId, ...design } = saved;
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
    edits: ReadonlyArray<DesignChange>,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const write = Effect.gen(function* () {
      for (const edit of edits) {
        const { id } = edit;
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
        const fields = {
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

  return DesignCanvasService.of({
    projectOf,
    list,
    subscribe,
    get,
    save,
    update,
    assign,
    forgetDeletedProjects,
  });
});

export const layer = Layer.effect(DesignCanvasService, make);
