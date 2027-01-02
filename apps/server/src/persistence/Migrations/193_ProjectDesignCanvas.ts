import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A canvas used to belong to one thread. The designs of a project's threads now share its canvas,
// and `design_revisions.thread_id` says who drew a page instead of repeating the canvas.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE designs_by_project (
      design_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      group_name TEXT,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      width INTEGER NOT NULL,
      starred INTEGER NOT NULL DEFAULT 0,
      captured_from TEXT,
      capture_tokens TEXT,
      revision INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    )
  `;
  // The canvases of one project all started at 0,0, so each one goes to the right of the last.
  yield* sql`
    INSERT INTO designs_by_project (
      design_id, project_id, title, group_name, x, y, width, starred, revision,
      created_at, updated_at, deleted_at
    )
    SELECT
      design_id, thread.project_id, designs.title, group_name,
      x + 6000 * (
        DENSE_RANK() OVER (PARTITION BY thread.project_id ORDER BY designs.thread_id) - 1
      ),
      y, width, starred, revision, designs.created_at, designs.updated_at, designs.deleted_at
    FROM designs
    JOIN orchestration_v2_projection_threads AS thread USING (thread_id)
  `;
  yield* sql`DROP TABLE designs`;
  yield* sql`ALTER TABLE designs_by_project RENAME TO designs`;
  yield* sql`CREATE INDEX idx_designs_project ON designs (project_id)`;

  yield* sql`
    CREATE TABLE design_revisions_by_drawer (
      design_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      thread_id TEXT,
      attachment_id TEXT NOT NULL,
      height INTEGER NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (design_id, revision)
    )
  `;
  yield* sql`
    INSERT INTO design_revisions_by_drawer
    SELECT design_id, revision, thread_id, attachment_id, height, model, created_at
    FROM design_revisions
    WHERE design_id IN (SELECT design_id FROM designs)
  `;
  yield* sql`DROP TABLE design_revisions`;
  yield* sql`ALTER TABLE design_revisions_by_drawer RENAME TO design_revisions`;
  yield* sql`CREATE INDEX idx_design_revisions_attachment ON design_revisions (attachment_id)`;

  yield* sql`
    CREATE TABLE design_agents (
      thread_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      design_ids TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX idx_design_agents_project ON design_agents (project_id)`;
});
