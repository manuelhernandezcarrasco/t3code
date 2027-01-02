import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  applyCanvasUpdate,
  type DesignCanvas as DesignCanvasState,
  type DesignCanvasUpdate,
} from "@t3tools/contracts/design";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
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
        Stream.mapAccum(
          (): DesignCanvasState | null => null,
          (canvas, update) => {
            const next = applyCanvasUpdate(canvas, update);
            return [next, next === null ? [] : [next]] as const;
          },
        ),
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

  it.effect("sends only what changed, which adds up to the canvas that list gives", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const projectId = ProjectId.make("followed");
      const draw = (title: string, threadId: string | null = null) =>
        designs.save({ projectId, title, ...page(title, threadId) });
      const one = yield* draw("One");
      const two = yield* draw("Two", "drawer");
      const updates = yield* Queue.unbounded<DesignCanvasUpdate>();
      // Takes the next update only once the last one was read, as a slow client would.
      const ready = yield* Queue.unbounded<void>();
      yield* designs.subscribe(projectId).pipe(
        Stream.runForEach((update) =>
          Queue.offer(updates, update).pipe(Effect.andThen(Queue.take(ready))),
        ),
        Effect.forkScoped,
      );
      let canvas = applyCanvasUpdate(null, yield* Queue.take(updates));
      const follow = Effect.gen(function* () {
        yield* Queue.offer(ready, undefined);
        const update = yield* Queue.take(updates);
        canvas = applyCanvasUpdate(canvas, update);
        return update;
      });
      const followed = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
        const update = yield* follow;
        assert.strictEqual(update.type, "changes");
        if (update.type !== "changes") return [];
        assert.sameMembers([...update.designs.map(({ id }) => id), ...update.removed], [...ids]);
        assert.deepStrictEqual(canvas, yield* designs.list(projectId));
        return Object.keys(update).sort();
      });

      const still = canvas?.designs.find(({ id }) => id === two.id);
      yield* designs.update(projectId, { changes: [{ id: one.id, x: 7, y: 9 }] });
      assert.deepStrictEqual(yield* followed([one.id]), ["designs", "removed", "type"]);
      assert.strictEqual(
        canvas?.designs.find(({ id }) => id === two.id),
        still,
      );

      const other = yield* designs.addPage({ projectId, name: "Copy", copyOf: one.pageId });
      const copies = (yield* designs.list(projectId)).designs.flatMap(({ id, pageId }) =>
        pageId === other.id ? [id] : [],
      );
      assert.lengthOf(copies, 2);
      yield* followed(copies);
      yield* designs.update(projectId, { pages: [{ id: other.id, deleted: true }] });
      yield* followed(copies);
      yield* designs.update(projectId, { pages: [{ id: other.id, deleted: false }] });
      yield* followed(copies);

      const tokens = { colors: [], type: [], radii: [{ value: "8px", uses: 1 }], shadows: [] };
      const captured = yield* designs.save({
        projectId,
        title: "Captured",
        ...page("captured"),
        capture: { url: "http://localhost:3000/", tokens },
      });
      yield* followed([captured.id]);
      assert.deepStrictEqual(canvas?.system?.radii, tokens.radii);
      yield* designs.update(projectId, { changes: [{ id: captured.id, deleted: true }] });
      yield* followed([captured.id]);
      assert.isNull(canvas?.system);

      // All of these come before the client asks again, and none may be lost.
      yield* designs.update(projectId, { changes: [{ id: one.id, title: "Uno" }] });
      yield* designs.update(projectId, { changes: [{ id: two.id, deleted: true }] });
      const note = yield* designs.addNote({
        projectId,
        pageId: one.pageId,
        note: { text: "Hi", color: "blue" },
      });
      yield* designs.assign({
        projectId,
        threadId: ThreadId.make("helper"),
        pageId: one.pageId,
        designIds: [one.id],
      });
      while (!canvas?.designs.some(({ id }) => id === note.id) || canvas.agents.length !== 1) {
        yield* follow;
      }
      assert.deepStrictEqual(canvas, yield* designs.list(projectId));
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

  it.effect("copies designs to any page with their layout, and keeps what they share", () =>
    Effect.gen(function* () {
      const designs = yield* DesignCanvas.DesignCanvasService;
      const sql = yield* SqlClient.SqlClient;
      const projectId = ProjectId.make("copied");
      const one = yield* designs.save({ projectId, title: "One", group: "Set", ...page("one") });
      const two = yield* designs.save({ projectId, title: "Two", group: "Set", ...page("two") });
      const note = yield* designs.addNote({
        projectId,
        pageId: one.pageId,
        note: { text: "Keep the header", color: "pink" },
        at: { x: 0, y: -400 },
      });
      const other = yield* designs.addPage({ projectId, name: "Other" });
      const copies = [one, two, note].map((design) => ({
        design,
        ...(design.note === null ? { revision: design.revision } : {}),
      }));
      const places = (ids: ReadonlyArray<string>) =>
        designs
          .list(projectId)
          .pipe(
            Effect.map((canvas) =>
              ids.map((id) => canvas.designs.find((design) => design.id === id)!),
            ),
          );

      // Nothing is in the way on the other page, so the copies land where the originals are.
      const there = yield* places(
        yield* designs.copy({ projectId, pageId: other.id, at: null, copies }),
      );
      assert.deepStrictEqual(
        there.map(({ title, x, y, pageId }) => [title, x, y, pageId]),
        [one, two, note].map(({ title, x, y }) => [title, x, y, other.id]),
      );
      assert.strictEqual(there[0]?.revisions[0]?.attachmentId, "one");
      assert.strictEqual(there[2]?.note?.text, "Keep the header");
      // On their own page they go beside the originals, in the same layout.
      const beside = yield* places(
        yield* designs.copy({ projectId, pageId: one.pageId, at: null, copies }),
      );
      assert.isAbove(beside[0]!.x, two.x + two.width);
      assert.strictEqual(beside[1]!.x - beside[0]!.x, two.x - one.x);
      assert.isAbove(Math.min(...beside.map(({ z }) => z)), two.z);

      yield* designs.update(projectId, { changes: [{ id: one.id, locked: true }] });
      const held = yield* designs
        .update(projectId, { changes: [{ id: one.id, x: 9 }] })
        .pipe(Effect.flip);
      assert.include(held.message, "is locked");

      // Only the newest edits by hand stay, and a page that a copy shows is never given up.
      const edit = (revision: number) =>
        designs.save({
          projectId,
          id: two.id,
          title: "Two",
          ...page(`two-${revision}`),
          changes: revision - 1,
        });
      yield* Effect.forEach(
        Array.from({ length: 102 }, (_, index) => index + 2),
        edit,
      );
      const late = yield* edit(3).pipe(Effect.flip);
      assert.include(late.message, "changed in the meantime");
      const edited = (yield* designs.get(two.id)).design;
      assert.deepStrictEqual(
        edited.revisions.map(({ revision }) => revision),
        [103, 1],
      );
      yield* designs.save({ projectId, id: two.id, title: "Two", ...page("agent", "drawer") });
      yield* designs.update(projectId, { changes: [{ id: two.id, revision: 50 }] });
      assert.deepStrictEqual(
        (yield* designs.get(two.id)).design.revisions.map(({ revision }) => revision),
        [104, 103, 50, 1],
      );
      yield* sql`
        UPDATE design_revisions SET attachment_id = 'two-2' WHERE design_id = ${there[1]!.id}
      `;
      assert.deepStrictEqual(yield* designs.forgetOldEdits(two.id), []);
      // The last edit before an agent's version is one the user can still open.
      yield* designs.update(projectId, { changes: [{ id: two.id, revision: 104 }] });
      yield* Effect.forEach(
        Array.from({ length: 101 }, (_, index) => index + 105),
        edit,
      );
      assert.lengthOf(yield* designs.forgetOldEdits(two.id), 100);
      assert.deepStrictEqual(
        (yield* designs.get(two.id)).design.revisions.map(({ revision }) => revision),
        [205, 104, 103, 1],
      );
    }),
  );
});
