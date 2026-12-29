import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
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

const page = (attachmentId: string) => ({
  attachmentId,
  width: 1440,
  height: 900,
  model: "test-model",
});

const insertThread = (id: ThreadId, lineage: object) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (
        ${id}, 'project-1', 'Thread', 'codex', 'full-access', 'default',
        '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ${JSON.stringify({ lineage })}
      )
    `,
  );

it.layer(layer)("DesignCanvasService", (it) => {
  it.effect("draws a delegated thread's designs on its parent's canvas, beside their group", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const parent = ThreadId.make("parent");
      const child = ThreadId.make("child");
      const fork = ThreadId.make("fork");
      yield* insertThread(parent, { parentThreadId: null, relationshipToParent: null });
      yield* insertThread(child, { parentThreadId: parent, relationshipToParent: "subagent" });
      yield* insertThread(fork, { parentThreadId: parent, relationshipToParent: "fork" });

      assert.strictEqual(yield* designs.ownerOf(child), parent);
      assert.strictEqual(yield* designs.ownerOf(fork), fork);

      const subscribed = yield* Deferred.make<void>();
      const seen = yield* designs.subscribe(child).pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.takeUntil((canvas) => canvas.designs.length === 3),
        Stream.runLast,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);

      const canvas = yield* designs.ownerOf(child);
      const first = yield* designs.save({ canvas, title: "A", group: "Home", ...page("a") });
      const variant = yield* designs.save({ canvas, title: "B", group: "Home", ...page("b") });
      const other = yield* designs.save({ canvas, title: "C", group: "Pricing", ...page("c") });
      assert.deepStrictEqual([first.x, first.y], [0, 0]);
      assert.isAbove(variant.x, first.x + first.width);
      assert.strictEqual(variant.y, first.y);
      assert.strictEqual(other.x, 0);
      assert.isAbove(other.y, 900);

      const latest = yield* Fiber.join(seen);
      assert.strictEqual(latest._tag === "Some" ? latest.value.threadId : null, parent);
      assert.deepStrictEqual((yield* designs.list(fork)).designs, []);

      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE orchestration_v2_projection_threads SET deleted_at = updated_at
        WHERE thread_id = ${parent}
      `;
      assert.strictEqual(yield* designs.ownerOf(child), child);
      yield* designs.get(first.id).pipe(Effect.flip);
      yield* designs.save({ canvas, title: "Late", ...page("late") }).pipe(Effect.flip);
    }),
  );

  it.effect("wraps a wide group, and never covers the group below it", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const canvas = ThreadId.make("wide");
      const draw = (group: string, attachmentId: string) =>
        designs.save({ canvas, title: attachmentId, group, ...page(attachmentId) });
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
      const canvas = ThreadId.make("solo");
      const { id } = yield* designs.save({ canvas, title: "Home", group: "Home", ...page("one") });
      const revised = yield* designs.save({ canvas, id, title: "Home", ...page("two") });
      assert.strictEqual(revised.group, "Home");
      assert.deepStrictEqual(
        revised.revisions.map((saved) => saved.attachmentId),
        ["two", "one"],
      );

      yield* designs.update(canvas, [{ id, revision: 1, starred: true }]);
      const restored = (yield* designs.get(id)).design;
      assert.strictEqual(restored.revision, 1);
      assert.isTrue(restored.starred);
      const third = yield* designs.save({ canvas, id, title: "Home", ...page("three") });
      assert.strictEqual(third.revision, 3);

      yield* designs.update(canvas, [{ id, deleted: true }]);
      assert.deepStrictEqual((yield* designs.list(canvas)).designs, []);
      const { updatedAt } = yield* designs.update(canvas, [{ id, deleted: false }]);
      assert.deepStrictEqual(
        (yield* designs.list(canvas)).designs.map((design) => design.updatedAt),
        [updatedAt],
      );

      const elsewhere = ThreadId.make("elsewhere");
      const error = yield* designs.update(elsewhere, [{ id, title: "Taken" }]).pipe(Effect.flip);
      assert.include(error.message, "design_list");
      const unsaved = yield* designs.update(canvas, [{ id, revision: 9 }]).pipe(Effect.flip);
      assert.include(unsaved.message, "no revision 9");
    }),
  );
});
