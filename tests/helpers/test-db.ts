// In-memory Postgres (PGlite) with every drizzle migration applied — tests
// run against the real schema without a server. One database per call.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Database } from "../../src/db/client.js";
import * as schema from "../../src/db/schema.js";

export async function createTestDb(): Promise<{ db: Database; close: () => Promise<void> }> {
  const client = new PGlite();
  const pg = drizzle(client, { schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  // Same query builder API as the postgres-js client the app uses.
  return { db: pg as unknown as Database, close: () => client.close() };
}
