import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import os from "node:os";
import { publishFlow, type Flow, type Publication } from "@killer-sb/domain";

export type ConnectedBot = {
  id: string;
  name: string;
  username: string;
  active: boolean;
  flowTitle: string | null;
  lastError: string | null;
};
export type BotRow = {
  project_id: string | null;
  id: string;
  name: string;
  username: string;
  token: string;
  enabled: number;
  active_flow: string | null;
  offset: number;
  cooldown: number;
  activated_at: number;
  last_error: string | null;
};
export type Session = {
  chatId: number;
  firstName: string;
  username: string;
  flowId: string;
  runId: string;
  nodeId: string | null;
  step: number;
  waiting: boolean;
  tags: string[];
  stopped: boolean;
};
export type Job = {
  id: string;
  session_id: string;
  bot_id: string;
  flow_id: string;
  node_id: string;
  run_id: string;
  step: number;
  due: number;
  state: string;
  attempts: number;
};

export function seal(value: unknown, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const payload = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    payload: payload.toString("base64"),
  });
}
export function unseal<T>(value: string, key: Buffer, aad: string): T {
  const envelope = JSON.parse(value);
  if (envelope.v !== 1) throw new Error("Неизвестная версия шифрования");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(envelope.iv, "base64"),
  );
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(envelope.payload, "base64")),
      decipher.final(),
    ]).toString("utf8"),
  ) as T;
}

export class LocalRepository {
  readonly db: DatabaseSync;
  constructor(
    database: string,
    private key: Buffer,
  ) {
    this.db = new DatabaseSync(database);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS bots(id TEXT PRIMARY KEY,name TEXT NOT NULL,username TEXT NOT NULL,token TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,active_flow TEXT,offset INTEGER NOT NULL DEFAULT 0,cooldown INTEGER NOT NULL DEFAULT 0,activated_at INTEGER NOT NULL DEFAULT 0,last_error TEXT);
      CREATE TABLE IF NOT EXISTS flows(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,bot_id TEXT NOT NULL,flow_id TEXT NOT NULL,node_id TEXT NOT NULL,run_id TEXT NOT NULL,step INTEGER NOT NULL,due INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS jobs_due ON jobs(state,due);
      CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,payload TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS updates(bot_id TEXT NOT NULL,update_id INTEGER NOT NULL,PRIMARY KEY(bot_id,update_id));
      CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,next_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
    this.transaction(() => {
      const columns = this.db.prepare("PRAGMA table_info(bots)").all();
      if (!columns.some((column) => column.name === "project_id"))
        this.db.exec("ALTER TABLE bots ADD COLUMN project_id TEXT");
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS bots_project ON bots(project_id)",
      );
    });
  }
  encode(value: unknown, aad: string) {
    return seal(value, this.key, aad);
  }
  decode<T>(value: string, aad: string): T {
    return unseal<T>(value, this.key, aad);
  }
  privateLookup(value: string) {
    return createHmac("sha256", this.key).update(value).digest("hex");
  }
  private transactionDepth = 0;
  transaction<T>(action: () => T): T {
    const depth = this.transactionDepth++,
      savepoint = `flowbot_${depth}`;
    try {
      this.db.exec(depth ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
      const result = action();
      this.db.exec(depth ? `RELEASE ${savepoint}` : "COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction)
        this.db.exec(
          depth ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : "ROLLBACK",
        );
      throw error;
    } finally {
      this.transactionDepth--;
    }
  }
  bot(id: string) {
    return this.db.prepare("SELECT * FROM bots WHERE id=?").get(id) as
      | BotRow
      | undefined;
  }
  bots() {
    return this.db
      .prepare("SELECT * FROM bots ORDER BY name")
      .all() as BotRow[];
  }
  listBots(projectId?: string): ConnectedBot[] {
    const bots =
      projectId === undefined
        ? this.bots()
        : (this.db
            .prepare("SELECT * FROM bots WHERE project_id=? ORDER BY name")
            .all(projectId) as BotRow[]);
    return bots.map((bot) => ({
      id: bot.id,
      name: bot.name,
      username: bot.username,
      active: Boolean(bot.enabled),
      flowTitle: bot.active_flow
        ? (this.publication(bot.active_flow)?.flow.title ?? null)
        : null,
      lastError: bot.last_error,
    }));
  }
  saveBot(
    id: string,
    name: string,
    username: string,
    token: string,
    projectId: string | null = null,
  ) {
    this.db
      .prepare(
        "INSERT INTO bots(id,name,username,token,project_id) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,username=excluded.username,token=excluded.token,project_id=COALESCE(bots.project_id,excluded.project_id),last_error=NULL",
      )
      .run(id, name, username, seal(token, this.key, `bot:${id}`), projectId);
  }
  token(id: string) {
    const bot = this.bot(id);
    if (!bot) throw new Error("Бот не найден");
    return unseal<string>(bot.token, this.key, `bot:${id}`);
  }
  publication(id: string): Publication | null {
    const row = this.db
      .prepare("SELECT payload FROM flows WHERE id=?")
      .get(id) as { payload: string } | undefined;
    return row ? unseal(row.payload, this.key, `flow:${id}`) : null;
  }
  activate(id: string, flow: Flow): Publication {
    const bot = this.bot(id);
    if (!bot) throw new Error("Бот не найден");
    const publication = publishFlow(
      flow,
      bot.active_flow ? this.publication(bot.active_flow) : null,
    );
    const flowId = randomUUID();
    this.transaction(() => {
      this.db
        .prepare("INSERT INTO flows VALUES(?,?,?)")
        .run(flowId, id, seal(publication, this.key, `flow:${flowId}`));
      this.db
        .prepare(
          "UPDATE bots SET active_flow=?,enabled=1,last_error=NULL,activated_at=? WHERE id=?",
        )
        .run(flowId, bot.enabled ? bot.activated_at : Date.now(), id);
    });
    return publication;
  }
  pause(id: string, error: string | null = null) {
    this.db
      .prepare("UPDATE bots SET enabled=0,last_error=? WHERE id=?")
      .run(error, id);
  }
  sessionKey(bot: string, chat: number) {
    return createHmac("sha256", this.key)
      .update(`${bot}:${chat}`)
      .digest("hex");
  }
  session(id: string): Session | null {
    const row = this.db
      .prepare("SELECT payload FROM sessions WHERE id=?")
      .get(id) as { payload: string } | undefined;
    return row ? unseal(row.payload, this.key, `session:${id}`) : null;
  }
  putSession(id: string, bot: string, session: Session) {
    this.db
      .prepare(
        "INSERT INTO sessions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      )
      .run(id, bot, seal(session, this.key, `session:${id}`));
  }
  queue(bot: string, key: string, session: Session, due = Date.now()) {
    if (!session.nodeId) return;
    this.db
      .prepare(
        "INSERT OR IGNORE INTO jobs(id,session_id,bot_id,flow_id,node_id,run_id,step,due) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        `${session.runId}:${session.step}`,
        key,
        bot,
        session.flowId,
        session.nodeId,
        session.runId,
        session.step,
        due,
      );
  }
  ticket(payload: {
    sessionId: string;
    runId: string;
    nodeId: string;
    handle: string;
  }) {
    const id = randomBytes(12).toString("base64url");
    this.db
      .prepare("INSERT INTO tickets VALUES(?,?,?)")
      .run(
        id,
        seal(payload, this.key, `ticket:${id}`),
        Date.now() + 7 * 86400000,
      );
    return id;
  }
  readTicket(id: string): {
    sessionId: string;
    runId: string;
    nodeId: string;
    handle: string;
  } | null {
    const row = this.db
      .prepare("SELECT payload FROM tickets WHERE id=? AND expires>?")
      .get(id, Date.now()) as { payload: string } | undefined;
    return row ? unseal(row.payload, this.key, `ticket:${id}`) : null;
  }
  workerOnline() {
    const row = this.db
      .prepare("SELECT value FROM meta WHERE key='worker'")
      .get() as { value: string } | undefined;
    return row ? Number(JSON.parse(row.value).expires) > Date.now() : false;
  }
  lease(owner: string) {
    return this.transaction(() => {
      const row = this.db
        .prepare("SELECT value FROM meta WHERE key='worker'")
        .get() as { value: string } | undefined;
      const current = row ? JSON.parse(row.value) : null;
      if (current && current.owner !== owner && current.expires > Date.now())
        return false;
      this.db
        .prepare(
          "INSERT INTO meta VALUES('worker',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .run(JSON.stringify({ owner, expires: Date.now() + 12000 }));
      return true;
    });
  }
  release(owner: string) {
    const row = this.db
      .prepare("SELECT value FROM meta WHERE key='worker'")
      .get() as { value: string } | undefined;
    if (row && JSON.parse(row.value).owner === owner)
      this.db.prepare("DELETE FROM meta WHERE key='worker'").run();
  }
  reserve(bot: string, chatKey: string, now: number) {
    return this.transaction(() => {
      const keys = [`bot:${bot}`, `chat:${chatKey}`];
      let ready = now;
      for (const key of keys) {
        const row = this.db
          .prepare("SELECT next_at FROM limits WHERE id=?")
          .get(key) as { next_at: number } | undefined;
        ready = Math.max(ready, row?.next_at ?? 0);
      }
      if (ready > now) return ready;
      keys.forEach((key, index) =>
        this.db
          .prepare(
            "INSERT INTO limits VALUES(?,?) ON CONFLICT(id) DO UPDATE SET next_at=excluded.next_at",
          )
          .run(key, now + (index ? 1100 : 60)),
      );
      return now;
    });
  }
}

let repository: LocalRepository | undefined;
export function getRepository(): LocalRepository {
  if (repository) return repository;
  const base =
    process.env.FLOWBOT_HOME ??
    path.join(
      process.env.LOCALAPPDATA ?? path.join(os.tmpdir(), "flowbot-local"),
      "flowbot",
    );
  const dataDir = path.join(base, "data"),
    keyDir = path.join(base, "keys");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(keyDir, "local-v1.key");
  if (!existsSync(keyPath)) {
    const temporary = path.join(keyDir, `key-${randomUUID()}.tmp`);
    writeFileSync(temporary, randomBytes(32), { flag: "wx", mode: 0o600 });
    try {
      linkSync(temporary, keyPath);
    } catch (error) {
      if (!existsSync(keyPath)) throw error;
    } finally {
      unlinkSync(temporary);
    }
  }
  const key = readFileSync(keyPath);
  if (key.length !== 32) throw new Error("Неверный локальный ключ шифрования");
  repository = new LocalRepository(path.join(dataDir, "flowbot.sqlite"), key);
  return repository;
}
