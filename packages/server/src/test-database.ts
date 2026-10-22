import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const schemas: string[] = [];
export async function testDatabase() {
  const connection = process.env.FLOWBOT_TEST_DATABASE_URL;
  if (!connection) return ":memory:";
  const schema = `flowbot_test_${randomUUID().replaceAll("-", "")}`;
  const pool = new Pool({ connectionString: connection, max: 1 });
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);
  } finally {
    await pool.end();
  }
  schemas.push(schema);
  const url = new URL(connection);
  url.searchParams.set("options", `-c search_path=${schema}`);
  return url.toString();
}
export async function cleanTestDatabases() {
  if (!schemas.length) return;
  const pool = new Pool({
    connectionString: process.env.FLOWBOT_TEST_DATABASE_URL,
    max: 1,
  });
  try {
    for (const schema of schemas.splice(0)) {
      if (!/^flowbot_test_[a-f0-9]{32}$/.test(schema))
        throw new Error("Unsafe test schema");
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    }
  } finally {
    await pool.end();
  }
}
