import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync } from "node:sqlite";
import { Pool, types, type PoolClient } from "pg";
import {
  sqliteSchema,
  mediaSchema,
  broadcastSchema,
  broadcastSourceStorageSchema,
  broadcastDeliverySchema,
  codeSchema,
  authSecuritySchema,
} from "./schema";

// Millisecond timestamps, revisions and counts remain exact JavaScript integers.
types.setTypeParser(20, (value) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number))
    throw new Error("Database integer exceeds safe range");
  return number;
});

export type RunResult = { changes: number };
export interface Database {
  readonly dialect: "sqlite" | "postgres";
  prepare(sql: string): {
    get(...values: any[]): Promise<any>;
    all(...values: any[]): Promise<any[]>;
    run(...values: any[]): Promise<RunResult>;
  };
  exec(sql: string): Promise<void>;
  transaction<T>(action: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function postgresSQL(sql: string) {
  let converted = sql
    .replace(/INSERT OR IGNORE INTO/gi, "INSERT INTO")
    .replace(
      /SELECT value FROM json_each\(\?\)/g,
      "SELECT value FROM jsonb_array_elements_text(?::jsonb) AS x(value)",
    )
    .replace(/\boffset\b/g, '"offset"')
    .replace(/\bmax\("offset",/g, 'greatest("offset",');
  if (/INSERT OR IGNORE INTO/i.test(sql))
    converted += " ON CONFLICT DO NOTHING";
  let parameter = 0;
  // Application SQL is static; question marks only occur at bind positions.
  return converted.replace(/\?/g, () => `$${++parameter}`);
}

const postgresSchema =
  sqliteSchema
    .replace(/PRAGMA[^;]+;/g, "")
    .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, "BIGSERIAL PRIMARY KEY")
    .replace(/\bINTEGER\b/g, "BIGINT")
    .replace(/\boffset\b/g, '"offset"')
    .replace("last_error TEXT)", "last_error TEXT,project_id TEXT)")
    .replace(
      "PRIMARY KEY(project_id,user_id))",
      "rowid BIGSERIAL UNIQUE,PRIMARY KEY(project_id,user_id))",
    )
    .replace(
      "checkpoint_revision BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(project_id,id))",
      "checkpoint_revision BIGINT NOT NULL DEFAULT 0,rowid BIGSERIAL UNIQUE,PRIMARY KEY(project_id,id))",
    ) + "\nCREATE INDEX IF NOT EXISTS bots_project ON bots(project_id);";

export class PostgresDatabase implements Database {
  readonly dialect = "postgres";
  readonly pool: Pool;
  readonly ready: Promise<void>;
  private context = new AsyncLocalStorage<{
    client: PoolClient;
    depth: number;
  }>();
  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 8,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
      application_name: "flowbot",
    });
    this.pool.on("error", () =>
      console.error("flowbot: idle database connection failed"),
    );
    this.ready = this.migrate();
  }
  private async migrate() {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(671947230)");
      await client.query(
        "CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
      );
      const existing = await client.query(
        "SELECT 1 FROM schema_migrations WHERE version=1",
      );
      if (!existing.rowCount) {
        await client.query(postgresSchema);
        await client.query("INSERT INTO schema_migrations(version) VALUES(1)");
      }
      if (
        !(await client.query("SELECT 1 FROM schema_migrations WHERE version=2"))
          .rowCount
      ) {
        await client.query(mediaSchema.replace(/\bINTEGER\b/g, "BIGINT"));
        await client.query("INSERT INTO schema_migrations(version) VALUES(2)");
      }
      if (
        !(await client.query("SELECT 1 FROM schema_migrations WHERE version=3"))
          .rowCount
      ) {
        await client.query(broadcastSchema.replace(/\bINTEGER\b/g, "BIGINT"));
        await client.query("INSERT INTO schema_migrations(version) VALUES(3)");
      }
      if (
        !(await client.query("SELECT 1 FROM schema_migrations WHERE version=4"))
          .rowCount
      ) {
        await client.query(broadcastSourceStorageSchema);
        await client.query("INSERT INTO schema_migrations(version) VALUES(4)");
      }
      if (
        !(await client.query("SELECT 1 FROM schema_migrations WHERE version=5"))
          .rowCount
      ) {
        await client.query(
          broadcastDeliverySchema.replace(/\bINTEGER\b/g, "BIGINT"),
        );
        await client.query("INSERT INTO schema_migrations(version) VALUES(5)");
      }
      if (
        !(await client.query("SELECT 1 FROM schema_migrations WHERE version=6"))
          .rowCount
      ) {
        await client.query(codeSchema.replace(/\bINTEGER\b/g, "BIGINT"));
        await client.query("INSERT INTO schema_migrations(version) VALUES(6)");
      }
      if (
        !(await client.query("SELECT 1 FROM schema_migrations WHERE version=7"))
          .rowCount
      ) {
        await client.query(authSecuritySchema);
        await client.query("INSERT INTO schema_migrations(version) VALUES(7)");
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async query(sql: string, values: any[] = []) {
    await this.ready;
    const client = this.context.getStore()?.client ?? this.pool;
    return client.query(postgresSQL(sql), values);
  }
  prepare(sql: string) {
    return {
      get: async (...values: any[]) => (await this.query(sql, values)).rows[0],
      all: async (...values: any[]) => (await this.query(sql, values)).rows,
      run: async (...values: any[]) => ({
        changes: (await this.query(sql, values)).rowCount ?? 0,
      }),
    };
  }
  async exec(sql: string) {
    await this.query(sql);
  }
  async transaction<T>(action: () => Promise<T>): Promise<T> {
    await this.ready;
    const parent = this.context.getStore();
    if (parent) {
      const savepoint = `flowbot_${parent.depth + 1}`;
      await parent.client.query(`SAVEPOINT ${savepoint}`);
      try {
        const result = await this.context.run(
          { client: parent.client, depth: parent.depth + 1 },
          action,
        );
        await parent.client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        await parent.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await parent.client.query(`RELEASE SAVEPOINT ${savepoint}`);
        throw error;
      }
    }
    for (let attempt = 0; ; attempt++) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        const result = await this.context.run({ client, depth: 0 }, action);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        const code = (error as { code?: string }).code;
        if (attempt >= 4 || (code !== "40001" && code !== "40P01")) throw error;
      } finally {
        client.release();
      }
    }
  }
  async close() {
    await this.pool.end();
  }
}

// Kept for existing databases, migration and fast isolated tests. Production uses PostgreSQL.
export class SqliteDatabase implements Database {
  readonly dialect = "sqlite";
  private native: DatabaseSync;
  private tail: Promise<unknown> = Promise.resolve();
  private context = new AsyncLocalStorage<number>();
  constructor(filename: string) {
    this.native = new DatabaseSync(filename);
    this.native.exec(
      sqliteSchema +
        mediaSchema +
        broadcastSchema +
        broadcastSourceStorageSchema +
        broadcastDeliverySchema +
        codeSchema +
        authSecuritySchema,
    );
    if (
      !this.native
        .prepare("PRAGMA table_info(bots)")
        .all()
        .some((c) => c.name === "project_id")
    )
      this.native.exec("ALTER TABLE bots ADD COLUMN project_id TEXT");
    if (
      !this.native
        .prepare("PRAGMA table_info(editor_documents)")
        .all()
        .some((c) => c.name === "checkpoint_revision")
    )
      this.native.exec(
        "ALTER TABLE editor_documents ADD COLUMN checkpoint_revision INTEGER NOT NULL DEFAULT 0; UPDATE editor_documents SET checkpoint_revision=revision",
      );
    this.native.exec(
      "CREATE INDEX IF NOT EXISTS bots_project ON bots(project_id)",
    );
  }
  private schedule<T>(action: () => T | Promise<T>): Promise<T> {
    if (this.context.getStore() !== undefined)
      return Promise.resolve().then(action);
    const pending = this.tail.then(action);
    this.tail = pending.catch(() => {});
    return pending;
  }
  prepare(sql: string) {
    return {
      get: (...values: any[]) =>
        this.schedule(() => this.native.prepare(sql).get(...values)),
      all: (...values: any[]) =>
        this.schedule(() => this.native.prepare(sql).all(...values)),
      run: (...values: any[]) =>
        this.schedule(() => ({
          changes: Number(this.native.prepare(sql).run(...values).changes),
        })),
    };
  }
  async exec(sql: string) {
    await this.schedule(() => this.native.exec(sql));
  }
  transaction<T>(action: () => Promise<T>): Promise<T> {
    return this.schedule(async () => {
      const depth = this.context.getStore(),
        savepoint = `flowbot_${(depth ?? -1) + 1}`;
      this.native.exec(
        depth === undefined ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`,
      );
      try {
        const result = await this.context.run((depth ?? -1) + 1, action);
        this.native.exec(
          depth === undefined ? "COMMIT" : `RELEASE ${savepoint}`,
        );
        return result;
      } catch (error) {
        this.native.exec(
          depth === undefined
            ? "ROLLBACK"
            : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`,
        );
        throw error;
      }
    });
  }
  async close() {
    await this.schedule(() => this.native.close());
  }
}

export function openDatabase(database: string): Database {
  return /^postgres(ql)?:\/\//.test(database)
    ? new PostgresDatabase(database)
    : new SqliteDatabase(database);
}
