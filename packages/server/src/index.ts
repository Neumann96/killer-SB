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
import { openDatabase, type Database } from "./database";
import path from "node:path";
import os from "node:os";
import { publishFlow, type Flow, type Publication } from "@killer-sb/domain";
import { validateMediaReferences } from "./media";
import type { CodeVariables, CodeValue } from "@killer-sb/domain/code";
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
  variables?: CodeVariables;
  telegramUpdate?: CodeValue;
  lastMessageId?: number;
  eventExecution?: boolean;
  eventVariables?: CodeVariables;
  // Campaign executions use their own state; contactKey points to the real subscription.
  contactKey?: string;
  broadcastId?: string;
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
  readonly db: Database;
  constructor(
    database: string,
    private key: Buffer,
  ) {
    this.db = openDatabase(database);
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
  async transaction<T>(action: () => Promise<T>): Promise<T> {
    return await this.db.transaction(action);
  }
  async bot(id: string) {
    return (await this.db.prepare("SELECT * FROM bots WHERE id=?").get(id)) as
      BotRow | undefined;
  }
  async bots() {
    return (await this.db
      .prepare("SELECT * FROM bots ORDER BY name")
      .all()) as BotRow[];
  }
  async listBots(projectId?: string): Promise<ConnectedBot[]> {
    const bots =
      projectId === undefined
        ? await this.bots()
        : ((await this.db
            .prepare("SELECT * FROM bots WHERE project_id=? ORDER BY name")
            .all(projectId)) as BotRow[]);
    return await Promise.all(
      bots.map(async (bot) => ({
        id: bot.id,
        name: bot.name,
        username: bot.username,
        active: Boolean(bot.enabled),
        flowTitle: bot.active_flow
          ? ((await this.publication(bot.active_flow))?.flow.title ?? null)
          : null,
        lastError: bot.last_error,
      })),
    );
  }
  async saveBot(
    id: string,
    name: string,
    username: string,
    token: string,
    projectId: string | null = null,
  ) {
    await this.db
      .prepare(
        "INSERT INTO bots(id,name,username,token,project_id) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,username=excluded.username,token=excluded.token,project_id=COALESCE(bots.project_id,excluded.project_id),last_error=NULL",
      )
      .run(id, name, username, seal(token, this.key, `bot:${id}`), projectId);
  }
  async token(id: string) {
    const bot = await this.bot(id);
    if (!bot) throw new Error("Бот не найден");
    return unseal<string>(bot.token, this.key, `bot:${id}`);
  }
  async publication(id: string): Promise<Publication | null> {
    const row = (await this.db
      .prepare("SELECT payload FROM flows WHERE id=?")
      .get(id)) as
      | {
          payload: string;
        }
      | undefined;
    return row ? unseal(row.payload, this.key, `flow:${id}`) : null;
  }
  async activate(id: string, flow: Flow): Promise<Publication> {
    const bot = await this.bot(id);
    if (!bot) throw new Error("Бот не найден");
    await validateMediaReferences(this, flow, bot.project_id);
    const publication = publishFlow(
      flow,
      bot.active_flow ? await this.publication(bot.active_flow) : null,
    );
    const flowId = randomUUID();
    await this.transaction(async () => {
      await this.db
        .prepare("INSERT INTO flows VALUES(?,?,?)")
        .run(flowId, id, seal(publication, this.key, `flow:${flowId}`));
      await this.db
        .prepare(
          "UPDATE bots SET active_flow=?,enabled=1,last_error=NULL,activated_at=? WHERE id=?",
        )
        .run(flowId, bot.enabled ? bot.activated_at : Date.now(), id);
    });
    return publication;
  }
  async pause(id: string, error: string | null = null) {
    await this.db
      .prepare("UPDATE bots SET enabled=0,last_error=? WHERE id=?")
      .run(error, id);
  }
  sessionKey(bot: string, chat: number) {
    return createHmac("sha256", this.key)
      .update(`${bot}:${chat}`)
      .digest("hex");
  }
  async session(id: string): Promise<Session | null> {
    const row = (await this.db
      .prepare(
        "SELECT payload FROM sessions WHERE id=? UNION ALL SELECT payload FROM broadcast_sessions WHERE id=? UNION ALL SELECT payload FROM event_sessions WHERE id=?",
      )
      .get(id, id, id)) as
      | {
          payload: string;
        }
      | undefined;
    return row ? unseal(row.payload, this.key, `session:${id}`) : null;
  }
  async putSession(id: string, bot: string, session: Session) {
    await this.db
      .prepare(
        session.eventExecution
          ? "INSERT INTO event_sessions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload"
          : session.contactKey
            ? "INSERT INTO broadcast_sessions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload"
            : "INSERT INTO sessions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      )
      .run(id, bot, seal(session, this.key, `session:${id}`));
  }
  async queue(bot: string, key: string, session: Session, due = Date.now()) {
    if (!session.nodeId) return;
    await this.db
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
    if (
      session.eventExecution &&
      [
        "pre_checkout_query",
        "shipping_query",
        "inline_query",
        "callback_query",
      ].includes(String(session.eventVariables?.event_type))
    )
      await this.db
        .prepare("INSERT OR IGNORE INTO code_urgent_jobs VALUES(?)")
        .run(`${session.runId}:${session.step}`);
  }
  async ticket(payload: {
    sessionId: string;
    runId: string;
    nodeId: string;
    handle: string;
  }) {
    const id = randomBytes(12).toString("base64url");
    await this.db
      .prepare("INSERT INTO tickets VALUES(?,?,?)")
      .run(
        id,
        seal(payload, this.key, `ticket:${id}`),
        Date.now() + 7 * 86400000,
      );
    return id;
  }
  async readTicket(id: string): Promise<{
    sessionId: string;
    runId: string;
    nodeId: string;
    handle: string;
  } | null> {
    const row = (await this.db
      .prepare("SELECT payload FROM tickets WHERE id=? AND expires>?")
      .get(id, Date.now())) as
      | {
          payload: string;
        }
      | undefined;
    return row ? unseal(row.payload, this.key, `ticket:${id}`) : null;
  }
  async workerOnline() {
    const row = (await this.db
      .prepare("SELECT value FROM meta WHERE key='worker'")
      .get()) as
      | {
          value: string;
        }
      | undefined;
    return row ? Number(JSON.parse(row.value).expires) > Date.now() : false;
  }
  async lease(owner: string) {
    return await this.transaction(async () => {
      const row = (await this.db
        .prepare("SELECT value FROM meta WHERE key='worker'")
        .get()) as
        | {
            value: string;
          }
        | undefined;
      const current = row ? JSON.parse(row.value) : null;
      if (current && current.owner !== owner && current.expires > Date.now())
        return false;
      await this.db
        .prepare(
          "INSERT INTO meta VALUES('worker',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .run(JSON.stringify({ owner, expires: Date.now() + 12000 }));
      return true;
    });
  }
  async release(owner: string) {
    const row = (await this.db
      .prepare("SELECT value FROM meta WHERE key='worker'")
      .get()) as
      | {
          value: string;
        }
      | undefined;
    if (row && JSON.parse(row.value).owner === owner)
      await this.db
        .prepare("DELETE FROM meta WHERE key='worker' AND value=?")
        .run(row.value);
  }
  async reserve(bot: string, chatKey: string, now: number) {
    return await this.transaction(async () => {
      const keys = [`bot:${bot}`, `chat:${chatKey}`];
      let ready = now;
      for (const key of keys) {
        const row = (await this.db
          .prepare("SELECT next_at FROM limits WHERE id=?")
          .get(key)) as
          | {
              next_at: number;
            }
          | undefined;
        ready = Math.max(ready, row?.next_at ?? 0);
      }
      if (ready > now) return ready;
      await Promise.all(
        keys.map(
          async (key, index) =>
            await this.db
              .prepare(
                "INSERT INTO limits VALUES(?,?) ON CONFLICT(id) DO UPDATE SET next_at=excluded.next_at",
              )
              .run(key, now + (index ? 1100 : 60)),
        ),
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
  if (process.env.NODE_ENV === "production" && !existsSync(keyPath))
    throw new Error(
      "Production encryption key is missing; restore the existing key before starting",
    );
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
  if (process.env.NODE_ENV === "production" && !process.env.DATABASE_URL)
    throw new Error("DATABASE_URL is required in production");
  repository = new LocalRepository(
    process.env.DATABASE_URL ?? path.join(dataDir, "flowbot.sqlite"),
    key,
  );
  return repository;
}
