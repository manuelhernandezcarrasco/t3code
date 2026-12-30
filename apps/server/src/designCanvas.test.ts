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

      const { pageId } = first;
      yield* designs.assign({ projectId, threadId: one, pageId, designIds: [] });
      yield* designs.update(projectId, {
        changes: [
          { id: variant.id, deleted: true },
          { id: other.id, deleted: true },
        ],
      });
      assert.deepStrictEqual(yield* working, { one: [] });
      yield* designs.assign({ projectId, threadId: one, pageId, designIds: null });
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

  it.effect("splits a canvas into pages that are copied, moved to, deleted and restored", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const projectId = ProjectId.make("paged");
      const canvas = designs.list(projectId);
      const [first] = (yield* canvas).pages;
      assert.isDefined(first);

      const home = yield* designs.save({ projectId, title: "Home", ...page("home", "drawer") });
      assert.strictEqual(home.pageId, first!.id);
      const logo = yield* designs.save({
        projectId,
        page: "References",
        title: "logo.png",
        ...page("logo"),
        file: { name: "logo.png", mimeType: "image/png", sizeBytes: 9, width: 400, height: 200 },
        at: { x: 40, y: 60 },
      });
      assert.deepStrictEqual([logo.x, logo.y], [40, 60]);
      const [, references] = (yield* canvas).pages;
      assert.strictEqual(references?.name, "References");
      // A name finds its page again, and an agent goes on where it was last asked.
      const drawnBy = { threadId: ThreadId.make("drawer"), model: null };
      yield* designs.assign({ projectId, ...drawnBy, pageId: references!.id, designIds: [] });
      const next = yield* designs.save({ projectId, title: "Next", ...page("next"), drawnBy });
      assert.strictEqual(next.pageId, references!.id);
      const stale = yield* designs
        .save({ projectId, page: "canvas-page:gone", title: "Lost", ...page("lost") })
        .pipe(Effect.flip);
      assert.include(stale.message, "no page");

      const copy = yield* designs.addPage({ projectId, name: "Copy", copyOf: references!.id });
      assert.deepStrictEqual(
        (yield* canvas).designs
          .filter(({ pageId }) => pageId === copy.id)
          .map(({ title, file, x, revisions }) => [
            title,
            file?.name,
            x,
            revisions[0]?.attachmentId,
          ]),
        [
          ["logo.png", "logo.png", 40, "logo"],
          ["Next", undefined, next.x, "next"],
        ],
      );

      yield* designs.update(projectId, { changes: [{ id: home.id, pageId: references!.id }] });
      const moved = (yield* designs.get(home.id)).design;
      assert.strictEqual(moved.pageId, references!.id);
      assert.isAbove(moved.x + moved.y, 0);

      yield* designs.update(projectId, { pages: [{ id: references!.id, deleted: true }] });
      const left = yield* canvas;
      assert.deepStrictEqual(
        left.pages.map(({ name }) => name),
        ["Page 1", "Copy"],
      );
      assert.lengthOf(left.designs, 2);
      yield* designs.update(projectId, {
        pages: [{ id: references!.id, deleted: false, position: 0 }],
      });
      const restored = yield* canvas;
      assert.deepStrictEqual(
        restored.pages.map(({ name }) => name),
        ["References", "Page 1", "Copy"],
      );
      assert.lengthOf(restored.designs, 5);

      const last = yield* designs
        .update(projectId, { pages: restored.pages.map(({ id }) => ({ id, deleted: true })) })
        .pipe(Effect.flip);
      assert.include(last.message, "at least one page");
      assert.lengthOf((yield* canvas).pages, 3);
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

      yield* designs.update(projectId, { changes: [{ id, revision: 1, starred: true }] });
      const restored = (yield* designs.get(id)).design;
      assert.strictEqual(restored.revision, 1);
      assert.isTrue(restored.starred);
      const third = yield* designs.save({ projectId, id, title: "Home", ...page("three") });
      assert.strictEqual(third.revision, 3);

      yield* designs.update(projectId, { changes: [{ id, deleted: true }] });
      assert.deepStrictEqual((yield* designs.list(projectId)).designs, []);
      const { updatedAt } = yield* designs.update(projectId, { changes: [{ id, deleted: false }] });
      assert.deepStrictEqual(
        (yield* designs.list(projectId)).designs.map((design) => design.updatedAt),
        [updatedAt],
      );

      const elsewhere = ProjectId.make("elsewhere");
      const error = yield* designs
        .update(elsewhere, { changes: [{ id, title: "Taken" }] })
        .pipe(Effect.flip);
      assert.include(error.message, "design_list");
      const unsaved = yield* designs
        .update(projectId, { changes: [{ id, revision: 9 }] })
        .pipe(Effect.flip);
      assert.include(unsaved.message, "no revision 9");
    }),
  );
});
