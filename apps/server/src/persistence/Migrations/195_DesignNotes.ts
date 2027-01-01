import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE designs ADD COLUMN z INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE designs ADD COLUMN locked INTEGER NOT NULL DEFAULT 0`;
  // A note is a design with words instead of revisions.
  yield* sql`ALTER TABLE designs ADD COLUMN note TEXT`;
});
