import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS designs (
      design_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      title TEXT NOT NULL,
      group_name TEXT,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      width INTEGER NOT NULL,
      starred INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    )
  `;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_designs_thread ON designs (thread_id)`;
  // `thread_id` repeats the canvas so that purging a deleted thread takes both tables' rows.
  yield* sql`
    CREATE TABLE IF NOT EXISTS design_revisions (
      design_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      thread_id TEXT NOT NULL,
      attachment_id TEXT NOT NULL,
      height INTEGER NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (design_id, revision)
    )
  `;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_design_revisions_thread ON design_revisions (thread_id)`;
});
