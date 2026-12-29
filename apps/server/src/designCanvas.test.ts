import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as DesignCanvas from "./designCanvas.ts";
import * as Sqlite from "./persistence/Sqlite.ts";

const layer = DesignCanvas.layer.pipe(
  Layer.provideMerge(Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom)),
);

const page = (attachmentId: string, threadId: string | null = null) => ({
  attachmentId,
  width: 1440,
  height: 900,
  drawnBy:
    threadId === null ? null : { threadId: ThreadId.make(threadId), model: "test-model" as const },
});

const insertThread = (id: ThreadId, projectId: ProjectId) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (
        ${id}, ${projectId}, 'Thread', 'codex', 'full-access', 'default',
        '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '{}'
      )
    `,
  );

it.layer(layer)("DesignCanvasService", (it) => {
  it.effect("shares one canvas between a project's threads, and knows what each works on", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const projectId = ProjectId.make("shared");
      const one = ThreadId.make("one");
      const two = ThreadId.make("two");
      yield* insertThread(one, projectId);
      yield* insertThread(two, projectId);
      assert.strictEqual(yield* designs.projectOf(one), projectId);
      assert.strictEqual(yield* designs.projectOf(two), projectId);

      const subscribed = yield* Deferred.make<void>();
      const seen = yield* designs.subscribe(projectId).pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.takeUntil((canvas) => canvas.designs.length === 3),
        Stream.runLast,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);

      const draw = (title: string, group: string, threadId: string) =>
        designs.save({ projectId, title, group, ...page(title, threadId) });
      const first = yield* draw("A", "Home", "one");
      const variant = yield* draw("B", "Home", "two");
      const other = yield* draw("C", "Pricing", "two");
      assert.deepStrictEqual([first.x, first.y], [0, 0]);
      assert.isAbove(variant.x, first.x + first.width);
      assert.strictEqual(variant.y, first.y);
      assert.strictEqual(other.x, 0);
      assert.isAbove(other.y, 900);

      const latest = yield* Fiber.join(seen);
      assert.strictEqual(latest._tag, "Some");
      const working = designs
        .list(projectId)
        .pipe(
          Effect.map(({ agents }) =>
            Object.fromEntries(agents.map(({ threadId, designIds }) => [threadId, designIds])),
          ),
        );
      assert.deepStrictEqual(yield* working, { one: [first.id], two: [variant.id, other.id] });

      yield* designs.assign({ projectId, threadId: one, designIds: [] });
      yield* designs.update(projectId, [
        { id: variant.id, deleted: true },
        { id: other.id, deleted: true },
      ]);
      assert.deepStrictEqual(yield* working, { one: [] });
      yield* designs.assign({ projectId, threadId: one, designIds: null });
      assert.deepStrictEqual(yield* working, {});
    }),
  );

  it.effect("forgets a deleted project's canvas, but not another's", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const sql = yield* SqlClient.SqlClient;
      const gone = ProjectId.make("gone");
      const kept = ProjectId.make("kept");
      yield* designs.save({ projectId: gone, title: "Gone", ...page("gone-page") });
      const stays = yield* designs.save({ projectId: kept, title: "Kept", ...page("kept-page") });
      yield* sql`
        INSERT INTO projection_projects
          (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
        VALUES (${gone}, 'Gone', '/gone', '[]', '2026-12-01T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z')
      `;
      assert.deepStrictEqual((yield* designs.list(gone)).designs, []);
      assert.deepStrictEqual(yield* designs.forgetDeletedProjects, ["gone-page"]);
      assert.strictEqual((yield* designs.get(stays.id)).projectId, kept);
    }),
  );

  it.effect("wraps a wide group, and never covers the group below it", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const projectId = ProjectId.make("wide");
      const draw = (group: string, attachmentId: string) =>
        designs.save({ projectId, title: attachmentId, group, ...page(attachmentId) });
      yield* Effect.forEach(["a1", "a2", "a3"], (id) => draw("A", id));
      const wrapped = yield* draw("A", "a4");
      assert.strictEqual(wrapped.x, 0);
      assert.isAbove(wrapped.y, 900);
      yield* draw("B", "b1");
      yield* Effect.forEach(["a5", "a6"], (id) => draw("A", id));
      const crowded = yield* draw("A", "a7");
      assert.strictEqual(crowded.y, wrapped.y);
      assert.isAbove(crowded.x, wrapped.x);
    }),
  );

  it.effect("keeps every revision, and restores an older one or a deleted design", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const projectId = ProjectId.make("solo");
      const { id } = yield* designs.save({
        projectId,
        title: "Home",
        group: "Home",
        ...page("one"),
      });
      const revised = yield* designs.save({ projectId, id, title: "Home", ...page("two") });
      assert.strictEqual(revised.group, "Home");
      assert.deepStrictEqual(
        revised.revisions.map((saved) => saved.attachmentId),
        ["two", "one"],
      );

      yield* designs.update(projectId, [{ id, revision: 1, starred: true }]);
      const restored = (yield* designs.get(id)).design;
      assert.strictEqual(restored.revision, 1);
      assert.isTrue(restored.starred);
      const third = yield* designs.save({ projectId, id, title: "Home", ...page("three") });
      assert.strictEqual(third.revision, 3);

      yield* designs.update(projectId, [{ id, deleted: true }]);
      assert.deepStrictEqual((yield* designs.list(projectId)).designs, []);
      const { updatedAt } = yield* designs.update(projectId, [{ id, deleted: false }]);
      assert.deepStrictEqual(
        (yield* designs.list(projectId)).designs.map((design) => design.updatedAt),
        [updatedAt],
      );

      const elsewhere = ProjectId.make("elsewhere");
      const error = yield* designs.update(elsewhere, [{ id, title: "Taken" }]).pipe(Effect.flip);
      assert.include(error.message, "design_list");
      const unsaved = yield* designs.update(projectId, [{ id, revision: 9 }]).pipe(Effect.flip);
      assert.include(unsaved.message, "no revision 9");
    }),
  );
});
