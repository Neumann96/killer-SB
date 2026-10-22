import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { PostgresDatabase } from "../packages/server/src/database";

const identifier = (name: string) => {
  if (!/^[a-z_]+$/.test(name))
    throw new Error("Unexpected database identifier");
  return `"${name}"`;
};
const checksum = (rows: Record<string, unknown>[], columns: string[]) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        rows
          .map((row) => JSON.stringify(columns.map((column) => row[column])))
          .sort(),
      ),
    )
    .digest("hex");

// Initial Flowbot cutover only. Ciphertext, IDs and password hashes are copied unchanged.
// This is deliberately separate from a future large Salebot/customer import pipeline.
export async function migrateSqlite(source: string, connectionString: string) {
  const sqlite = new DatabaseSync(source, { readOnly: true });
  const target = new PostgresDatabase(connectionString);
  const report: { table: string; rows: number; checksum: string }[] = [];
  try {
    await target.ready;
    const client = await target.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
      await client.query("SELECT pg_advisory_xact_lock(671947230)");
      const tables = sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as { name: string }[];
      for (const { name } of tables) {
        const table = identifier(name);
        const columns = (
          sqlite.prepare(`PRAGMA table_info(${table})`).all() as {
            name: string;
          }[]
        ).map((row) => row.name);
        const names = columns.map(identifier).join(",");
        if (
          Number(
            (await client.query(`SELECT count(*) AS count FROM ${table}`))
              .rows[0].count,
          )
        )
          throw new Error(
            `Target table ${name} is not empty; refusing to overwrite`,
          );
        const rows = sqlite
          .prepare(`SELECT ${names} FROM ${table} ORDER BY rowid`)
          .all();
        for (const row of rows)
          await client.query(
            `INSERT INTO ${table}(${names}) VALUES(${columns.map((_, index) => `$${index + 1}`).join(",")})`,
            columns.map((column) => row[column]),
          );
        const actual = (await client.query(`SELECT ${names} FROM ${table}`))
          .rows;
        const expected = checksum(rows, columns);
        if (
          rows.length !== actual.length ||
          checksum(actual, columns) !== expected
        )
          throw new Error(
            `Verification failed for ${name}; transaction rolled back`,
          );
        report.push({ table: name, rows: rows.length, checksum: expected });
      }
      await client.query(
        "SELECT setval(pg_get_serial_sequence('editor_history','seq'), COALESCE((SELECT max(seq) FROM editor_history),1), EXISTS(SELECT 1 FROM editor_history))",
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return report;
  } finally {
    sqlite.close();
    await target.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const source = process.argv[2];
  if (!source || !process.env.DATABASE_URL)
    throw new Error(
      "Usage: DATABASE_URL=... node migrate-sqlite.mjs source.sqlite",
    );
  console.log(
    JSON.stringify(
      await migrateSqlite(source, process.env.DATABASE_URL),
      null,
      2,
    ),
  );
}
