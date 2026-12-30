import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Splits each project's canvas into named pages. What it already shows becomes its first page,
// whose id the server derives from the project's the same way.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE canvas_pages (
      page_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    )
  `;
  yield* sql`CREATE INDEX idx_canvas_pages_project ON canvas_pages (project_id)`;
  yield* sql`
    INSERT INTO canvas_pages (page_id, project_id, name, position, created_at, updated_at)
    SELECT 'canvas-page:' || project_id, project_id, 'Page 1', 0, MIN(created_at), MAX(updated_at)
    FROM designs GROUP BY project_id
  `;
  yield* sql`ALTER TABLE designs ADD COLUMN page_id TEXT NOT NULL DEFAULT ''`;
  yield* sql`UPDATE designs SET page_id = 'canvas-page:' || project_id`;
  yield* sql`ALTER TABLE designs ADD COLUMN file TEXT`;
  yield* sql`ALTER TABLE design_agents ADD COLUMN page_id TEXT NOT NULL DEFAULT ''`;
  yield* sql`UPDATE design_agents SET page_id = 'canvas-page:' || project_id`;
});
