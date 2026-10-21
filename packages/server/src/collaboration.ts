import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import {
  emptyFlow,
  readWorkspace,
  type Flow,
  type Publication,
} from "@killer-sb/domain";
import {
  applyDelta,
  assertStructure,
  composeDeltas,
  deltaSchema,
  ownerPermissions,
  permissionsSchema,
  reverseDelta,
  touchedBlocks,
  type Account,
  type BlockLease,
  type Delta,
  type DocumentEvent,
  type DocumentSnapshot,
  type HistoryCounts,
  type Member,
  type Permissions,
  type Project,
} from "@killer-sb/domain/collaboration";
import { getRepository, LocalRepository } from "./index";

export class CollaborationError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const fail = (status: number, message: string): never => {
  throw new CollaborationError(status, message);
};
const emailSchema = z.string().trim().toLowerCase().email().max(254);
const passwordSchema = z.string().min(12).max(256);
const idSchema = z.string().min(1).max(120);
export const commandSchema = z.object({
  operationId: z.string().uuid(),
  editorId: z.string().uuid(),
  kind: z.enum(["edit", "undo", "redo", "layout"]),
  delta: deltaSchema.optional(),
  groupId: z.string().max(150).nullable().optional(),
  tokens: z.record(z.string().max(120), z.string().max(150)).default({}),
});
export type Command = z.infer<typeof commandSchema>;
type UserRow = {
  id: string;
  email_key: string;
  salt: string;
  password: string;
  payload: string;
};
type DocumentRow = {
  project_id: string;
  id: string;
  title: string;
  payload: string;
  revision: number;
  checkpoint_revision: number;
};
type HistoryRow = {
  seq: number;
  payload: string;
  group_id: string | null;
  updated_at: number;
  state: string;
};
type LeaseRow = {
  block_id: string;
  user_id: string;
  editor_id: string;
  token: string;
  generation: string;
  expires_at: number;
};
type OperationRow = { actor_id: string; signature: string; payload: string };
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const passwordHash = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, result) => (error ? reject(error) : resolve(result)),
    ),
  );

// Wakeups are an optimization. SSE also tails the indexed persistent event log,
// so a different Next worker or a missed in-process notification cannot lose edits.
const busKey = Symbol.for("flowbot.collaboration.wakeups");
const globalBus = globalThis as typeof globalThis & {
  [busKey]?: Map<string, Set<() => void>>;
};
const bus = (globalBus[busKey] ??= new Map<string, Set<() => void>>());
export function observeDocument(
  projectId: string,
  documentId: string,
  callback: () => void,
) {
  const room = `${projectId}:${documentId}`;
  const listeners = bus.get(room) ?? new Set<() => void>();
  bus.set(room, listeners);
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
    if (!listeners.size) bus.delete(room);
  };
}
function wake(projectId: string, documentId: string) {
  for (const callback of bus.get(`${projectId}:${documentId}`) ?? [])
    queueMicrotask(callback);
}

export class CollaborationRepository {
  readonly db;
  private documentsCache = new Map<
    string,
    {
      revision: number;
      checkpoint: string;
      head: string | null;
      value: { flow: Flow; publication: Publication | null };
    }
  >();
  constructor(readonly repository: LocalRepository) {
    this.db = repository.db;
    repository.transaction(() => {
      this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,email_key TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,password TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS account_sessions_user ON account_sessions(user_id);
      CREATE TABLE IF NOT EXISTS auth_attempts(id TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,title TEXT NOT NULL,owner_id TEXT NOT NULL,legacy_import INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS project_members(project_id TEXT NOT NULL,user_id TEXT NOT NULL,permissions TEXT NOT NULL,PRIMARY KEY(project_id,user_id));
      CREATE INDEX IF NOT EXISTS project_members_user ON project_members(user_id,project_id);
      CREATE TABLE IF NOT EXISTS editor_documents(project_id TEXT NOT NULL,id TEXT NOT NULL,title TEXT NOT NULL,payload TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,checkpoint_revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(project_id,id));
      CREATE TABLE IF NOT EXISTS editor_leases(project_id TEXT NOT NULL,document_id TEXT NOT NULL,block_id TEXT NOT NULL,user_id TEXT NOT NULL,editor_id TEXT NOT NULL,token TEXT NOT NULL,generation TEXT NOT NULL,expires_at INTEGER NOT NULL,PRIMARY KEY(project_id,document_id,block_id));
      CREATE TABLE IF NOT EXISTS editor_events(project_id TEXT NOT NULL,document_id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(project_id,document_id,revision));
      CREATE TABLE IF NOT EXISTS editor_operations(project_id TEXT NOT NULL,document_id TEXT NOT NULL,id TEXT NOT NULL,actor_id TEXT NOT NULL,signature TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(project_id,document_id,id));
      CREATE TABLE IF NOT EXISTS editor_history(seq INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT NOT NULL,document_id TEXT NOT NULL,user_id TEXT NOT NULL,group_id TEXT,updated_at INTEGER NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS editor_history_user ON editor_history(project_id,document_id,user_id,seq);
    `);
      const columns = this.db
        .prepare("PRAGMA table_info(editor_documents)")
        .all();
      if (!columns.some((column) => column.name === "checkpoint_revision")) {
        this.db.exec(
          "ALTER TABLE editor_documents ADD COLUMN checkpoint_revision INTEGER NOT NULL DEFAULT 0; UPDATE editor_documents SET checkpoint_revision=revision",
        );
      }
    });
  }
  private userRow(id: string) {
    return this.db.prepare("SELECT * FROM accounts WHERE id=?").get(id) as
      | UserRow
      | undefined;
  }
  account(id: string): Account {
    const row = this.userRow(id);
    if (!row) return fail(401, "Войдите в аккаунт.");
    return {
      id: row.id,
      ...this.repository.decode<{ name: string; email: string }>(
        row.payload,
        `account:${row.id}`,
      ),
    };
  }
  session(token: string | null): Account | null {
    if (!token || token.length > 100) return null;
    const row = this.db
      .prepare(
        "SELECT user_id FROM account_sessions WHERE id=? AND expires_at>?",
      )
      .get(digest(token), Date.now()) as { user_id: string } | undefined;
    return row ? this.account(row.user_id) : null;
  }
  logout(token: string | null) {
    if (token)
      this.db
        .prepare("DELETE FROM account_sessions WHERE id=?")
        .run(digest(token));
  }
  configured() {
    return Boolean(this.db.prepare("SELECT 1 FROM accounts LIMIT 1").get());
  }
  private attempt(key: string, maximum: number) {
    this.repository.transaction(() => {
      const id = this.repository.privateLookup(key),
        now = Date.now();
      const row = this.db
        .prepare("SELECT attempts,expires_at FROM auth_attempts WHERE id=?")
        .get(id) as { attempts: number; expires_at: number } | undefined;
      if (row && row.expires_at > now && row.attempts >= maximum)
        return fail(
          429,
          "Слишком много попыток. Попробуйте через несколько минут.",
        );
      this.db
        .prepare(
          "INSERT INTO auth_attempts VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET attempts=excluded.attempts,expires_at=excluded.expires_at",
        )
        .run(
          id,
          row && row.expires_at > now ? row.attempts + 1 : 1,
          row && row.expires_at > now ? row.expires_at : now + 300000,
        );
    });
  }
  private newSession(userId: string) {
    const token = randomBytes(32).toString("base64url");
    this.db
      .prepare("INSERT INTO account_sessions VALUES(?,?,?)")
      .run(digest(token), userId, Date.now() + 7 * 86400000);
    return token;
  }
  async register(input: unknown) {
    const data = z
      .object({
        email: emailSchema,
        password: passwordSchema,
        name: z.string().trim().min(1).max(80),
      })
      .parse(input);
    this.attempt("register-global", 30);
    const salt = randomBytes(16).toString("hex"),
      password = (await passwordHash(data.password, salt)).toString("hex"),
      id = randomUUID();
    return this.repository.transaction(() => {
      const first = !this.configured();
      try {
        this.db
          .prepare("INSERT INTO accounts VALUES(?,?,?,?,?)")
          .run(
            id,
            this.repository.privateLookup(data.email),
            salt,
            password,
            this.repository.encode(
              { name: data.name, email: data.email },
              `account:${id}`,
            ),
          );
      } catch {
        return fail(409, "Аккаунт с таким email уже существует.");
      }
      if (first) {
        const project = this.createProjectInside(id, "Мой проект", true);
        this.db
          .prepare("UPDATE bots SET project_id=? WHERE project_id IS NULL")
          .run(project.id);
      }
      return {
        user: this.account(id),
        token: this.newSession(id),
        projects: this.projects(id),
      };
    });
  }
  async login(input: unknown) {
    const data = z
      .object({ email: emailSchema, password: z.string().max(256) })
      .parse(input);
    this.attempt(`login:${data.email}`, 8);
    this.attempt("login-global", 100);
    const row = this.db
      .prepare("SELECT * FROM accounts WHERE email_key=?")
      .get(this.repository.privateLookup(data.email)) as UserRow | undefined;
    const hash = await passwordHash(
      data.password,
      row?.salt ?? "flowbot-missing-account-salt",
    );
    if (!row || !timingSafeEqual(hash, Buffer.from(row.password, "hex")))
      return fail(401, "Неверный email или пароль.");
    this.db
      .prepare("DELETE FROM auth_attempts WHERE id=?")
      .run(this.repository.privateLookup(`login:${data.email}`));
    return {
      user: this.account(row.id),
      token: this.newSession(row.id),
      projects: this.projects(row.id),
    };
  }
  permission(
    userId: string,
    projectId: string,
    capability?: keyof Permissions,
  ): Project {
    const project = this.db
      .prepare(
        "SELECT projects.*,project_members.permissions FROM projects JOIN project_members ON project_members.project_id=projects.id WHERE projects.id=? AND project_members.user_id=?",
      )
      .get(projectId, userId) as
      | {
          id: string;
          title: string;
          owner_id: string;
          legacy_import: number;
          permissions: string;
        }
      | undefined;
    if (!project) return fail(403, "Нет доступа к проекту.");
    const permissions =
      project.owner_id === userId
        ? ownerPermissions
        : permissionsSchema.parse(JSON.parse(project.permissions));
    if (capability && !permissions[capability])
      return fail(403, "Недостаточно прав для этого действия.");
    return {
      id: project.id,
      title: project.title,
      ownerId: project.owner_id,
      permissions,
      legacyImport: Boolean(project.legacy_import),
    };
  }
  projects(userId: string): Project[] {
    const rows = this.db
      .prepare(
        "SELECT project_id FROM project_members WHERE user_id=? ORDER BY rowid",
      )
      .all(userId) as { project_id: string }[];
    return rows.map((row) => this.permission(userId, row.project_id));
  }
  private createProjectInside(
    userId: string,
    title: string,
    legacy = false,
  ): Project {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO projects VALUES(?,?,?,?)")
      .run(id, title, userId, legacy ? 1 : 0);
    this.db
      .prepare("INSERT INTO project_members VALUES(?,?,?)")
      .run(id, userId, JSON.stringify(ownerPermissions));
    this.insertDocument(id, emptyFlow(randomUUID(), "Лист 1"));
    return this.permission(userId, id);
  }
  createProject(userId: string, title: unknown) {
    this.account(userId);
    return this.repository.transaction(() =>
      this.createProjectInside(
        userId,
        z.string().trim().min(1).max(100).parse(title),
      ),
    );
  }
  members(userId: string, projectId: string): Member[] {
    const project = this.permission(userId, projectId, "members");
    return (
      this.db
        .prepare(
          "SELECT user_id,permissions FROM project_members WHERE project_id=?",
        )
        .all(projectId) as { user_id: string; permissions: string }[]
    ).map((row) => ({
      ...this.account(row.user_id),
      owner: row.user_id === project.ownerId,
      permissions:
        row.user_id === project.ownerId
          ? ownerPermissions
          : permissionsSchema.parse(JSON.parse(row.permissions)),
    }));
  }
  changeMember(userId: string, projectId: string, input: unknown) {
    const data = z
      .object({ email: emailSchema, permissions: permissionsSchema.nullable() })
      .parse(input);
    return this.repository.transaction(() => {
      const project = this.permission(userId, projectId, "members");
      const target = this.db
        .prepare("SELECT id FROM accounts WHERE email_key=?")
        .get(this.repository.privateLookup(data.email)) as
        | { id: string }
        | undefined;
      if (!target)
        return fail(
          404,
          "Аккаунт не найден. Участник сначала должен зарегистрироваться в flowbot.",
        );
      if (target.id === project.ownerId)
        return fail(403, "Права владельца проекта нельзя изменить.");
      const current = this.db
        .prepare(
          "SELECT permissions FROM project_members WHERE project_id=? AND user_id=?",
        )
        .get(projectId, target.id) as { permissions: string } | undefined;
      if (
        project.ownerId !== userId &&
        current &&
        Object.entries(
          permissionsSchema.parse(JSON.parse(current.permissions)),
        ).some(
          ([key, value]) =>
            value && !project.permissions[key as keyof Permissions],
        )
      )
        return fail(403, "Эти права может изменить только владелец.");
      if (
        project.ownerId !== userId &&
        (target.id === userId ||
          (data.permissions &&
            Object.entries(data.permissions).some(
              ([key, value]) =>
                value && !project.permissions[key as keyof Permissions],
            )))
      )
        return fail(403, "Эти права может изменить только владелец.");
      if (data.permissions)
        this.db
          .prepare(
            "INSERT INTO project_members VALUES(?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET permissions=excluded.permissions",
          )
          .run(projectId, target.id, JSON.stringify(data.permissions));
      else
        this.db
          .prepare(
            "DELETE FROM project_members WHERE project_id=? AND user_id=?",
          )
          .run(projectId, target.id);
      if (!data.permissions?.edit)
        this.db
          .prepare("DELETE FROM editor_leases WHERE project_id=? AND user_id=?")
          .run(projectId, target.id);
      return this.members(userId, projectId);
    });
  }
  private insertDocument(
    projectId: string,
    flow: Flow,
    publication: Publication | null = null,
  ) {
    assertStructure(flow);
    this.db
      .prepare(
        "INSERT INTO editor_documents(project_id,id,title,payload,revision,checkpoint_revision) VALUES(?,?,?,?,0,0)",
      )
      .run(
        projectId,
        flow.id,
        flow.title,
        this.repository.encode(
          { flow, publication },
          `document:${projectId}:${flow.id}`,
        ),
      );
  }
  documents(userId: string, projectId: string) {
    this.permission(userId, projectId);
    return this.db
      .prepare(
        "SELECT id,title FROM editor_documents WHERE project_id=? ORDER BY rowid",
      )
      .all(projectId) as { id: string; title: string }[];
  }
  createDocument(userId: string, projectId: string, title: unknown) {
    return this.repository.transaction(() => {
      this.permission(userId, projectId, "edit");
      if (this.documents(userId, projectId).length >= 50)
        return fail(422, "В проекте может быть до 50 листов.");
      const flow = emptyFlow(
        randomUUID(),
        z.string().trim().min(1).max(100).parse(title),
      );
      this.insertDocument(projectId, flow);
      return { id: flow.id, title: flow.title };
    });
  }
  importLegacy(userId: string, projectId: string, input: unknown) {
    const data = readWorkspace(input);
    return this.repository.transaction(() => {
      const project = this.permission(userId, projectId, "edit");
      if (project.ownerId !== userId || !project.legacyImport)
        return fail(409, "Перенос уже выполнен или недоступен этому проекту.");
      if (
        this.db
          .prepare(
            "SELECT 1 FROM editor_documents WHERE project_id=? AND revision>0 LIMIT 1",
          )
          .get(projectId)
      )
        return fail(
          409,
          "В проекте уже есть изменения. Исходные данные сохранены в браузере.",
        );
      this.db
        .prepare("DELETE FROM editor_documents WHERE project_id=?")
        .run(projectId);
      for (const sheet of data.sheets)
        this.insertDocument(projectId, sheet.flow, sheet.publication);
      this.db
        .prepare("UPDATE projects SET legacy_import=0 WHERE id=?")
        .run(projectId);
      return { activeId: data.activeSheetId };
    });
  }
  private documentRow(projectId: string, documentId: string): DocumentRow {
    const row = this.db
      .prepare("SELECT * FROM editor_documents WHERE project_id=? AND id=?")
      .get(projectId, documentId) as DocumentRow | undefined;
    if (!row) return fail(404, "Лист не найден.");
    return row;
  }
  private payload(row: DocumentRow) {
    const key = `${row.project_id}:${row.id}`,
      cached = this.documentsCache.get(key);
    // Verify the cached journal head too: a surrounding transaction might have
    // rolled back after this repository read an uncommitted publication.
    const cachedHead =
      cached && cached.revision > row.checkpoint_revision
        ? ((
            this.db
              .prepare(
                "SELECT payload FROM editor_events WHERE project_id=? AND document_id=? AND revision=?",
              )
              .get(row.project_id, row.id, cached.revision) as
              | { payload: string }
              | undefined
          )?.payload ?? null)
        : null;
    const usable =
      cached &&
      cached.checkpoint === row.payload &&
      cached.revision >= row.checkpoint_revision &&
      cached.revision <= row.revision &&
      cached.head === cachedHead;
    let value = usable
      ? cached.value
      : this.repository.decode<{ flow: Flow; publication: Publication | null }>(
          row.payload,
          `document:${key}`,
        );
    let revision = usable ? cached.revision : row.checkpoint_revision,
      head = usable ? cached.head : null;
    const events = this.db
      .prepare(
        "SELECT revision,payload FROM editor_events WHERE project_id=? AND document_id=? AND revision>? AND revision<=? ORDER BY revision",
      )
      .all(row.project_id, row.id, revision, row.revision) as {
      revision: number;
      payload: string;
    }[];
    for (const item of events) {
      if (item.revision !== revision + 1)
        throw new Error("Incomplete document journal");
      const event = this.repository.decode<DocumentEvent>(
        item.payload,
        `event:${key}:${item.revision}`,
      );
      value = {
        flow: event.delta.length
          ? applyDelta(value.flow, event.delta)
          : value.flow,
        publication: event.publication ?? value.publication,
      };
      revision = item.revision;
      head = item.payload;
    }
    if (revision !== row.revision)
      throw new Error("Incomplete document journal");
    this.documentsCache.delete(key);
    this.documentsCache.set(key, {
      revision,
      checkpoint: row.payload,
      head,
      value,
    });
    if (this.documentsCache.size > 8)
      this.documentsCache.delete(this.documentsCache.keys().next().value!);
    return value;
  }
  history(
    userId: string,
    projectId: string,
    documentId: string,
  ): HistoryCounts {
    const rows = this.db
      .prepare(
        "SELECT state,count(*) AS amount FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? GROUP BY state",
      )
      .all(projectId, documentId, userId) as {
      state: string;
      amount: number;
    }[];
    return {
      undo: rows.find((row) => row.state === "applied")?.amount ?? 0,
      redo: rows.find((row) => row.state === "undone")?.amount ?? 0,
    };
  }
  leases(projectId: string, documentId: string): BlockLease[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM editor_leases WHERE project_id=? AND document_id=? AND expires_at>? ORDER BY block_id",
        )
        .all(projectId, documentId, Date.now()) as LeaseRow[]
    ).map((row) => ({
      blockId: row.block_id,
      userId: row.user_id,
      editorId: row.editor_id,
      name: this.account(row.user_id).name,
      generation: row.generation,
      expiresAt: row.expires_at,
    }));
  }
  snapshot(
    userId: string,
    projectId: string,
    documentId: string,
    pending: string[] = [],
  ): DocumentSnapshot {
    this.permission(userId, projectId);
    const row = this.documentRow(projectId, documentId);
    return {
      ...structuredClone(this.payload(row)),
      revision: row.revision,
      leases: this.leases(projectId, documentId),
      history: this.history(userId, projectId, documentId),
      acknowledged: pending
        .slice(0, 200)
        .filter((id) =>
          Boolean(
            this.db
              .prepare(
                "SELECT 1 FROM editor_operations WHERE project_id=? AND document_id=? AND id=? AND actor_id=?",
              )
              .get(projectId, documentId, id, userId),
          ),
        ),
    };
  }
  exportProject(userId: string, projectId: string) {
    const documents = this.documents(userId, projectId);
    return {
      schemaVersion: 2,
      activeSheetId: documents[0]?.id,
      sheets: documents.map((doc) => ({
        id: doc.id,
        ...structuredClone(this.payload(this.documentRow(projectId, doc.id))),
      })),
    };
  }
  acquire(
    userId: string,
    projectId: string,
    documentId: string,
    blockId: string,
    editorId: string,
  ) {
    idSchema.parse(blockId);
    z.string().uuid().parse(editorId);
    const result = this.repository.transaction(() => {
      this.permission(userId, projectId, "edit");
      if (
        !this.payload(this.documentRow(projectId, documentId)).flow.nodes.some(
          (node) => node.id === blockId,
        )
      )
        return fail(404, "Блок не найден.");
      const existing = this.db
        .prepare(
          "SELECT * FROM editor_leases WHERE project_id=? AND document_id=? AND block_id=?",
        )
        .get(projectId, documentId, blockId) as LeaseRow | undefined;
      if (
        existing &&
        existing.expires_at > Date.now() &&
        (existing.user_id !== userId || existing.editor_id !== editorId)
      )
        return fail(
          423,
          `Блок редактирует ${this.account(existing.user_id).name}.`,
        );
      const token = randomBytes(24).toString("base64url"),
        generation = randomUUID(),
        expiresAt = Date.now() + 30000;
      this.db
        .prepare(
          "INSERT INTO editor_leases VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(project_id,document_id,block_id) DO UPDATE SET user_id=excluded.user_id,editor_id=excluded.editor_id,token=excluded.token,generation=excluded.generation,expires_at=excluded.expires_at",
        )
        .run(
          projectId,
          documentId,
          blockId,
          userId,
          editorId,
          token,
          generation,
          expiresAt,
        );
      return {
        blockId,
        userId,
        editorId,
        token,
        generation,
        expiresAt,
        name: this.account(userId).name,
      };
    });
    wake(projectId, documentId);
    return result;
  }
  renew(
    userId: string,
    projectId: string,
    documentId: string,
    blockId: string,
    editorId: string,
    token: string,
  ) {
    this.permission(userId, projectId, "edit");
    const result = this.db
      .prepare(
        "UPDATE editor_leases SET expires_at=? WHERE project_id=? AND document_id=? AND block_id=? AND user_id=? AND editor_id=? AND token=? AND expires_at>?",
      )
      .run(
        Date.now() + 30000,
        projectId,
        documentId,
        blockId,
        userId,
        editorId,
        token,
        Date.now(),
      );
    if (!result.changes)
      return fail(409, "Право редактирования истекло. Откройте блок заново.");
    wake(projectId, documentId);
  }
  release(
    userId: string,
    projectId: string,
    documentId: string,
    blockId: string,
    editorId: string,
    token: string,
  ) {
    this.permission(userId, projectId);
    this.db
      .prepare(
        "DELETE FROM editor_leases WHERE project_id=? AND document_id=? AND block_id=? AND user_id=? AND editor_id=? AND token=?",
      )
      .run(projectId, documentId, blockId, userId, editorId, token);
    wake(projectId, documentId);
  }
  private checkChanges(
    userId: string,
    projectId: string,
    documentId: string,
    flow: Flow,
    delta: Delta,
    command: Command,
  ) {
    for (const blockId of touchedBlocks(delta)) {
      const row = this.db
        .prepare(
          "SELECT * FROM editor_leases WHERE project_id=? AND document_id=? AND block_id=? AND expires_at>?",
        )
        .get(projectId, documentId, blockId, Date.now()) as
        | LeaseRow
        | undefined;
      const owned =
        row &&
        row.user_id === userId &&
        row.editor_id === command.editorId &&
        row.token === command.tokens[blockId];
      if (row && !owned)
        return fail(423, `Блок редактирует ${this.account(row.user_id).name}.`);
      if (
        delta.some(
          (change) => change.entity === "field" && change.id === blockId,
        ) &&
        command.kind === "edit" &&
        !owned
      )
        return fail(409, "Перед изменением откройте блок для редактирования.");
    }
    if (
      delta.some(
        (change) =>
          change.entity === "node" &&
          change.before?.kind === "start" &&
          !change.after,
      )
    )
      return fail(422, "Стартовый блок нельзя удалить.");
    if (
      delta.some(
        (change) => change.entity === "node" && change.before && change.after,
      )
    )
      return fail(422, "Содержимое блока изменяется отдельными полями.");
    for (const change of delta)
      if (
        change.entity === "field" &&
        (change.before === undefined || change.after === undefined)
      )
        return fail(422, "Некорректное изменение.");
  }
  command(
    userId: string,
    projectId: string,
    documentId: string,
    input: unknown,
  ): DocumentEvent {
    const command = commandSchema.parse(input);
    const signature = digest(
      JSON.stringify({
        kind: command.kind,
        delta: command.delta ?? null,
        groupId: command.groupId ?? null,
      }),
    );
    const result = this.repository.transaction(() => {
      this.permission(userId, projectId, "edit");
      const duplicate = this.db
        .prepare(
          "SELECT * FROM editor_operations WHERE project_id=? AND document_id=? AND id=?",
        )
        .get(projectId, documentId, command.operationId) as
        | OperationRow
        | undefined;
      if (duplicate) {
        if (duplicate.actor_id !== userId || duplicate.signature !== signature)
          return fail(409, "Идентификатор операции уже использован.");
        const event = this.repository.decode<DocumentEvent>(
          duplicate.payload,
          `operation:${projectId}:${documentId}:${command.operationId}`,
        );
        return {
          ...event,
          history: this.history(userId, projectId, documentId),
        };
      }
      const row = this.documentRow(projectId, documentId),
        payload = this.payload(row);
      let historyRow: HistoryRow | undefined;
      let delta = command.delta ?? [];
      if (command.kind === "undo" || command.kind === "redo") {
        historyRow = this.db
          .prepare(
            `SELECT * FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? AND state=? ORDER BY seq ${command.kind === "undo" ? "DESC" : "ASC"} LIMIT 1`,
          )
          .get(
            projectId,
            documentId,
            userId,
            command.kind === "undo" ? "applied" : "undone",
          ) as HistoryRow | undefined;
        if (!historyRow)
          return fail(409, "Нет действий для отмены или повтора.");
        const saved = this.repository.decode<Delta>(
          historyRow.payload,
          `history:${projectId}:${documentId}:${userId}`,
        );
        delta = command.kind === "undo" ? reverseDelta(saved) : saved;
      }
      if (
        !delta.length ||
        (command.kind === "layout" &&
          delta.some((change) => change.entity !== "position"))
      )
        return fail(422, "Некорректная операция.");
      // Deleting a node captures its latest position, including moves made after
      // the original action. Repeated undo/redo must not resurrect old coordinates.
      delta = delta.map((change) => {
        if (change.entity !== "node" || !change.before) return change;
        const current = payload.flow.nodes.find(
          (node) => node.id === change.id,
        );
        return current
          ? {
              ...change,
              before: { ...change.before, position: current.position },
            }
          : change;
      });
      this.checkChanges(
        userId,
        projectId,
        documentId,
        payload.flow,
        delta,
        command,
      );
      let flow: Flow;
      try {
        flow = applyDelta(payload.flow, delta);
        assertStructure(flow);
      } catch {
        return fail(
          409,
          "Изменение конфликтует с текущей схемой. Обновите данные; ваши правки сохранены локально.",
        );
      }
      const nextRevision = row.revision + 1;
      if (nextRevision % 25 === 0)
        this.db
          .prepare(
            "UPDATE editor_documents SET title=?,payload=?,revision=?,checkpoint_revision=? WHERE project_id=? AND id=?",
          )
          .run(
            flow.title,
            this.repository.encode(
              { ...payload, flow },
              `document:${projectId}:${documentId}`,
            ),
            nextRevision,
            nextRevision,
            projectId,
            documentId,
          );
      else
        this.db
          .prepare(
            "UPDATE editor_documents SET title=?,revision=? WHERE project_id=? AND id=?",
          )
          .run(flow.title, nextRevision, projectId, documentId);
      this.db
        .prepare(
          "DELETE FROM editor_leases WHERE project_id=? AND document_id=? AND block_id NOT IN (SELECT value FROM json_each(?))",
        )
        .run(
          projectId,
          documentId,
          JSON.stringify(flow.nodes.map((node) => node.id)),
        );
      const semantic = delta.filter((change) => change.entity !== "position");
      if (historyRow)
        this.db
          .prepare("UPDATE editor_history SET state=?,payload=? WHERE seq=?")
          .run(
            command.kind === "undo" ? "undone" : "applied",
            this.repository.encode(
              command.kind === "undo" ? reverseDelta(semantic) : semantic,
              `history:${projectId}:${documentId}:${userId}`,
            ),
            historyRow.seq,
          );
      else if (semantic.length) {
        this.db
          .prepare(
            "DELETE FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? AND state='undone'",
          )
          .run(projectId, documentId, userId);
        const previous = this.db
          .prepare(
            "SELECT * FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? ORDER BY seq DESC LIMIT 1",
          )
          .get(projectId, documentId, userId) as HistoryRow | undefined;
        if (
          command.groupId &&
          previous?.group_id === command.groupId &&
          Date.now() - previous.updated_at < 1500 &&
          semantic.every((change) => change.entity === "field")
        ) {
          const combined = composeDeltas(
            this.repository.decode<Delta>(
              previous.payload,
              `history:${projectId}:${documentId}:${userId}`,
            ),
            semantic,
          );
          if (combined.length)
            this.db
              .prepare(
                "UPDATE editor_history SET payload=?,updated_at=? WHERE seq=?",
              )
              .run(
                this.repository.encode(
                  combined,
                  `history:${projectId}:${documentId}:${userId}`,
                ),
                Date.now(),
                previous.seq,
              );
          else
            this.db
              .prepare("DELETE FROM editor_history WHERE seq=?")
              .run(previous.seq);
        } else
          this.db
            .prepare(
              "INSERT INTO editor_history(project_id,document_id,user_id,group_id,updated_at,state,payload) VALUES(?,?,?,?,?,'applied',?)",
            )
            .run(
              projectId,
              documentId,
              userId,
              command.groupId ?? null,
              Date.now(),
              this.repository.encode(
                semantic,
                `history:${projectId}:${documentId}:${userId}`,
              ),
            );
        this.db
          .prepare(
            "DELETE FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? AND seq NOT IN (SELECT seq FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? ORDER BY seq DESC LIMIT 50)",
          )
          .run(projectId, documentId, userId, projectId, documentId, userId);
      }
      const event: DocumentEvent = {
        revision: row.revision + 1,
        operationId: command.operationId,
        actorId: userId,
        delta,
        history: this.history(userId, projectId, documentId),
      };
      const encoded = this.repository.encode(
        event,
        `operation:${projectId}:${documentId}:${command.operationId}`,
      );
      this.db
        .prepare("INSERT INTO editor_operations VALUES(?,?,?,?,?,?)")
        .run(
          projectId,
          documentId,
          command.operationId,
          userId,
          signature,
          encoded,
        );
      this.db
        .prepare("INSERT INTO editor_events VALUES(?,?,?,?)")
        .run(
          projectId,
          documentId,
          event.revision,
          this.repository.encode(
            event,
            `event:${projectId}:${documentId}:${event.revision}`,
          ),
        );
      return event;
    });
    wake(projectId, documentId);
    return result;
  }
  events(
    userId: string,
    projectId: string,
    documentId: string,
    since: number,
  ): DocumentEvent[] {
    this.permission(userId, projectId);
    return (
      this.db
        .prepare(
          "SELECT revision,payload FROM editor_events WHERE project_id=? AND document_id=? AND revision>? ORDER BY revision LIMIT 200",
        )
        .all(projectId, documentId, since) as {
        revision: number;
        payload: string;
      }[]
    ).map((row) =>
      this.repository.decode(
        row.payload,
        `event:${projectId}:${documentId}:${row.revision}`,
      ),
    );
  }
  savePublication(
    userId: string,
    projectId: string,
    documentId: string,
    publication: Publication,
  ) {
    const event = this.repository.transaction(() => {
      this.permission(userId, projectId, "publish");
      const row = this.documentRow(projectId, documentId),
        payload = this.payload(row);
      const event: DocumentEvent = {
        revision: row.revision + 1,
        operationId: randomUUID(),
        actorId: userId,
        delta: [],
        history: this.history(userId, projectId, documentId),
        publication,
      };
      this.db
        .prepare(
          "UPDATE editor_documents SET payload=?,revision=revision+1,checkpoint_revision=revision+1 WHERE project_id=? AND id=?",
        )
        .run(
          this.repository.encode(
            { ...payload, publication },
            `document:${projectId}:${documentId}`,
          ),
          projectId,
          documentId,
        );
      this.db
        .prepare("INSERT INTO editor_events VALUES(?,?,?,?)")
        .run(
          projectId,
          documentId,
          event.revision,
          this.repository.encode(
            event,
            `event:${projectId}:${documentId}:${event.revision}`,
          ),
        );
      return event;
    });
    wake(projectId, documentId);
    return event;
  }
}
let instance: CollaborationRepository | undefined;
export function getCollaborationRepository() {
  return (instance ??= new CollaborationRepository(getRepository()));
}
