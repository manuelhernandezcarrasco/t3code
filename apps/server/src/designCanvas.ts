import { DesignId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  Design,
  type DesignCanvas,
  type DesignChange,
  DesignError,
  DesignRevision,
  type DesignUpdateResult,
} from "@t3tools/contracts/design";
import { placeDesign } from "@t3tools/shared/design";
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
  /** The canvas's own thread, from `ownerOf`. */
  readonly canvas: ThreadId;
  /** Adds a revision to this design instead of a new design. */
  readonly id?: DesignId | undefined;
  readonly title: string;
  readonly group?: string | undefined;
  readonly width: number;
  readonly height: number;
  readonly attachmentId: string;
  readonly model: string | null;
}

export class DesignCanvasService extends Context.Service<
  DesignCanvasService,
  {
    /** Whose canvas a thread draws on: a subagent's and a side chat's work shows on the parent's. */
    readonly ownerOf: (threadId: ThreadId) => Effect.Effect<ThreadId, DesignError>;
    readonly list: (threadId: ThreadId) => Effect.Effect<DesignCanvas, DesignError>;
    readonly subscribe: (threadId: ThreadId) => Stream.Stream<DesignCanvas, DesignError>;
    /** A design on any thread's canvas, so another thread can build it. */
    readonly get: (
      id: DesignId,
    ) => Effect.Effect<{ readonly canvas: ThreadId; readonly design: Design }, DesignError>;
    readonly save: (input: SaveDesignInput) => Effect.Effect<Design, DesignError>;
    readonly update: (
      threadId: ThreadId,
      changes: ReadonlyArray<DesignChange>,
    ) => Effect.Effect<DesignUpdateResult, DesignError>;
  }
>()("t3/designCanvas/DesignCanvasService") {}

const Row = Schema.Struct({
  ...Design.fields,
  starred: Schema.BooleanFromBit,
  revisions: Schema.fromJsonString(Schema.Array(DesignRevision)),
  threadId: Schema.String,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const fail = (message: string, extra?: { designId?: DesignId; cause?: unknown }) =>
  new DesignError({ message, ...extra });

const notOnCanvas = (id: DesignId) =>
  fail(`No design ${id} is on this thread's canvas. Call design_list for the ids.`, {
    designId: id,
  });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<ThreadId>();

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

  const ownerOf = Effect.fn("DesignCanvasService.ownerOf")(function* (threadId: ThreadId) {
    const rows = yield* sql<{ readonly threadId: ThreadId }>`
        WITH RECURSIVE owner(thread_id, parent_id, depth) AS (
          VALUES (NULL, ${threadId}, 0)
          UNION ALL
          SELECT
            thread.thread_id,
            CASE
              WHEN json_extract(thread.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                OR json_extract(thread.payload_json, '$.lineage.sideChat') = 1
              THEN json_extract(thread.payload_json, '$.lineage.parentThreadId')
            END,
            owner.depth + 1
          FROM owner
          JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = owner.parent_id
            AND thread.deleted_at IS NULL
          WHERE owner.depth < 32
        )
        SELECT thread_id AS "threadId" FROM owner
        WHERE thread_id IS NOT NULL
        ORDER BY depth DESC
        LIMIT 1
      `;
    return rows[0]?.threadId ?? threadId;
  }, orFail("Could not find the thread's design canvas."));

  const readDesigns = (where: Statement.Fragment) =>
    sql`
      SELECT
        design_id AS "id", thread_id AS "threadId", title, group_name AS "group", x, y, width,
        starred, revision, created_at AS "createdAt", updated_at AS "updatedAt",
        (
          SELECT json_group_array(json_object(
            'revision', listed.revision, 'attachmentId', listed.attachment_id,
            'height', listed.height, 'model', listed.model, 'createdAt', listed.created_at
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
          SELECT 1 FROM orchestration_v2_projection_threads AS thread
          WHERE thread.thread_id = designs.thread_id AND thread.deleted_at IS NOT NULL
        )
      ORDER BY created_at, design_id
    `.pipe(Effect.flatMap(decodeRows));

  const listCanvas = Effect.fnUntraced(
    function* (canvas: ThreadId) {
      const rows = yield* readDesigns(sql`thread_id = ${canvas}`);
      return {
        threadId: canvas,
        designs: rows.map(({ threadId: _threadId, ...design }) => design),
      } satisfies DesignCanvas;
    },
    NodeSqliteClient.readOnly,
    orFail("Could not read the design canvas."),
  );

  const list = Effect.fn("DesignCanvasService.list")(function* (threadId: ThreadId) {
    return yield* listCanvas(yield* ownerOf(threadId));
  });

  const subscribe: DesignCanvasService["Service"]["subscribe"] = (threadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const canvas = yield* ownerOf(threadId);
        // Subscribe before reading so a change between the two is not lost.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(listCanvas(canvas)),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((changed) => changed === canvas),
            // Each change sends the whole canvas, so a slow client needs only the newest.
            Stream.buffer({ capacity: 1, strategy: "sliding" }),
            Stream.mapEffect(() => listCanvas(canvas)),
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
    const { threadId, ...design } = row;
    return { canvas: threadId as ThreadId, design };
  });

  const save = Effect.fn("DesignCanvasService.save")(function* (input: SaveDesignInput) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const { canvas } = input;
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
          WHERE designs.thread_id = ${canvas} AND deleted_at IS NULL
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
            (design_id, thread_id, title, group_name, x, y, width, revision, created_at, updated_at)
          VALUES
            (${id}, ${canvas}, ${input.title}, ${group}, ${x}, ${y}, ${input.width}, 1, ${now}, ${now})
        `;
      } else {
        const latest = yield* sql<{ readonly revision: number }>`
          SELECT MAX(design_revisions.revision) AS revision
          FROM designs JOIN design_revisions USING (design_id)
          WHERE design_id = ${id} AND designs.thread_id = ${canvas} AND deleted_at IS NULL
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
          (${id}, ${revision}, ${canvas}, ${input.attachmentId}, ${input.height}, ${input.model}, ${now})
      `;
      const [saved] = yield* readDesigns(sql`design_id = ${id}`);
      if (saved === undefined) return yield* notOnCanvas(id);
      const { threadId: _threadId, ...design } = saved;
      return design;
    });
    // Uninterruptible so a cancelled request cannot commit without telling subscribers.
    return yield* sql.withTransaction(write).pipe(
      orFail("Could not save the design."),
      Effect.tap(() => PubSub.publish(changes, canvas)),
      Effect.uninterruptible,
    );
  });

  const update = Effect.fn("DesignCanvasService.update")(function* (
    threadId: ThreadId,
    edits: ReadonlyArray<DesignChange>,
  ) {
    const canvas = yield* ownerOf(threadId);
    const now = DateTime.formatIso(yield* DateTime.now);
    const write = Effect.gen(function* () {
      for (const edit of edits) {
        const { id } = edit;
        if (edit.revision !== undefined) {
          const saved = yield* sql`
            SELECT 1 FROM design_revisions
            WHERE design_id = ${id} AND thread_id = ${canvas} AND revision = ${edit.revision}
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
          WHERE design_id = ${id} AND thread_id = ${canvas}
          RETURNING design_id
        `;
        if (updated.length === 0) return yield* notOnCanvas(id);
      }
      return { updatedAt: now };
    });
    return yield* sql.withTransaction(write).pipe(
      orFail("Could not update the design canvas."),
      Effect.tap(() => PubSub.publish(changes, canvas)),
      Effect.uninterruptible,
    );
  });

  return DesignCanvasService.of({ ownerOf, list, subscribe, get, save, update });
});

export const layer = Layer.effect(DesignCanvasService, make);
