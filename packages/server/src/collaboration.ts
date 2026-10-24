import { createHash, randomBytes, randomUUID } from "node:crypto";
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
import { validateMediaReferences } from "./media";
import { passwordPolicyError } from "@killer-sb/domain/password-policy";
import {
  passwords,
  PasswordCapacityError,
  minimumPasswordLength,
  validSessionToken,
} from "./auth-password";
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
const passwordSchema = z.string().min(minimumPasswordLength).max(256);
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
type OperationRow = {
  actor_id: string;
  signature: string;
  payload: string;
};
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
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
      value: {
        flow: Flow;
        publication: Publication | null;
      };
    }
  >();
  constructor(readonly repository: LocalRepository) {
    this.db = repository.db;
  }
  private async userRow(id: string) {
    return (await this.db
      .prepare("SELECT * FROM accounts WHERE id=?")
      .get(id)) as UserRow | undefined;
  }
  async account(id: string): Promise<Account> {
    const row = await this.userRow(id);
    if (!row) return fail(401, "Войдите в аккаунт.");
    return {
      id: row.id,
      ...this.repository.decode<{
        name: string;
        email: string;
      }>(row.payload, `account:${row.id}`),
    };
  }
  async session(token: string | null): Promise<Account | null> {
    if (!validSessionToken(token)) return null;
    const row = (await this.db
      .prepare(
        "SELECT user_id FROM account_sessions WHERE id=? AND expires_at>?",
      )
      .get(digest(token), Date.now())) as
      | {
          user_id: string;
        }
      | undefined;
    return row ? await this.account(row.user_id) : null;
  }
  async logout(token: string | null) {
    if (validSessionToken(token))
      await this.db
        .prepare("DELETE FROM account_sessions WHERE id=?")
        .run(digest(token));
  }
  async configured() {
    return Boolean(
      await this.db.prepare("SELECT 1 FROM accounts LIMIT 1").get(),
    );
  }
  private async attempt(key: string, maximum: number) {
    await this.repository.transaction(async () => {
      const id = this.repository.privateLookup(key),
        now = Date.now();
      await this.db
        .prepare("DELETE FROM auth_attempts WHERE expires_at<=?")
        .run(now);
      const row = (await this.db
        .prepare("SELECT attempts,expires_at FROM auth_attempts WHERE id=?")
        .get(id)) as
        | {
            attempts: number;
            expires_at: number;
          }
        | undefined;
      if (row && row.expires_at > now && row.attempts >= maximum)
        return fail(
          429,
          "Слишком много попыток. Попробуйте через несколько минут.",
        );
      await this.db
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
  private async newSession(userId: string) {
    const token = randomBytes(32).toString("base64url");
    await this.db
      .prepare("DELETE FROM account_sessions WHERE expires_at<=?")
      .run(Date.now());
    await this.db
      .prepare("INSERT INTO account_sessions VALUES(?,?,?)")
      .run(digest(token), userId, Date.now() + 7 * 86400000);
    return token;
  }
  async register(
    input: unknown,
    client = "direct",
    previousToken: string | null = null,
  ) {
    const data = z
      .object({
        email: emailSchema,
        password: passwordSchema,
        name: z.string().trim().min(1).max(80),
      })
      .parse(input);
    const passwordError = passwordPolicyError(data.password);
    if (passwordError) return fail(400, passwordError);
    await this.attempt(`register-source:${client}`, 30);
    let credentials: { salt: string; password: string };
    try {
      credentials = await passwords.create(data.password);
    } catch (error) {
      if (error instanceof PasswordCapacityError)
        return fail(
          503,
          "Сервис входа занят. Повторите через несколько секунд.",
        );
      throw error;
    }
    const { salt, password } = credentials,
      id = randomUUID();
    return await this.repository.transaction(async () => {
      const first = !(await this.configured());
      try {
        await this.db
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
      } catch (error) {
        if (
          !["23505", "ERR_SQLITE_ERROR"].includes(
            (error as { code?: string }).code ?? "",
          )
        )
          throw error;
        return fail(409, "Аккаунт с таким email уже существует.");
      }
      if (first) {
        const project = await this.createProjectInside(id, "Мой проект", true);
        await this.db
          .prepare("UPDATE bots SET project_id=? WHERE project_id IS NULL")
          .run(project.id);
      }
      await this.logout(previousToken);
      return {
        user: await this.account(id),
        token: await this.newSession(id),
        projects: await this.projects(id),
      };
    });
  }
  async login(
    input: unknown,
    client = "direct",
    previousToken: string | null = null,
  ) {
    const data = z
      .object({ email: emailSchema, password: z.string().max(256) })
      .parse(input);
    // Reserve the source limit first: blocked callers cannot grow email buckets.
    await this.attempt(`login-source:${client}`, 100);
    await this.attempt(`login:${data.email}`, 8);
    const row = (await this.db
      .prepare("SELECT * FROM accounts WHERE email_key=?")
      .get(this.repository.privateLookup(data.email))) as UserRow | undefined;
    let verification: { valid: boolean; upgrade: string | null };
    try {
      verification = await passwords.verify(data.password, row);
    } catch (error) {
      await this.db
        .prepare(
          "UPDATE auth_attempts SET attempts=attempts-1 WHERE id=? AND attempts>0",
        )
        .run(this.repository.privateLookup(`login:${data.email}`));
      if (error instanceof PasswordCapacityError)
        return fail(
          503,
          "Сервис входа занят. Повторите через несколько секунд.",
        );
      throw error;
    }
    if (!row || !verification.valid)
      return fail(401, "Неверный email или пароль.");
    return this.repository.transaction(async () => {
      const current = await this.userRow(row.id);
      if (
        !current ||
        (current.password !== row.password &&
          current.password !== verification.upgrade) ||
        current.salt !== row.salt
      )
        return fail(401, "Неверный email или пароль.");
      if (verification.upgrade)
        await this.db
          .prepare("UPDATE accounts SET password=? WHERE id=? AND password=?")
          .run(verification.upgrade, row.id, row.password);
      await this.db
        .prepare("DELETE FROM auth_attempts WHERE id=?")
        .run(this.repository.privateLookup(`login:${data.email}`));
      await this.logout(previousToken);
      return {
        user: await this.account(row.id),
        token: await this.newSession(row.id),
        projects: await this.projects(row.id),
      };
    });
  }
  async permission(
    userId: string,
    projectId: string,
    capability?: keyof Permissions,
  ): Promise<Project> {
    const project = (await this.db
      .prepare(
        "SELECT projects.*,project_members.permissions FROM projects JOIN project_members ON project_members.project_id=projects.id WHERE projects.id=? AND project_members.user_id=?",
      )
      .get(projectId, userId)) as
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
  async projects(userId: string): Promise<Project[]> {
    const rows = (await this.db
      .prepare(
        "SELECT project_id FROM project_members WHERE user_id=? ORDER BY rowid",
      )
      .all(userId)) as {
      project_id: string;
    }[];
    return await Promise.all(
      rows.map(async (row) => await this.permission(userId, row.project_id)),
    );
  }
  private async createProjectInside(
    userId: string,
    title: string,
    legacy = false,
  ): Promise<Project> {
    const id = randomUUID();
    await this.db
      .prepare("INSERT INTO projects VALUES(?,?,?,?)")
      .run(id, title, userId, legacy ? 1 : 0);
    await this.db
      .prepare(
        "INSERT INTO project_members(project_id,user_id,permissions) VALUES(?,?,?)",
      )
      .run(id, userId, JSON.stringify(ownerPermissions));
    await this.insertDocument(id, emptyFlow(randomUUID(), "Лист 1"));
    return await this.permission(userId, id);
  }
  async createProject(userId: string, title: unknown) {
    await this.account(userId);
    return await this.repository.transaction(
      async () =>
        await this.createProjectInside(
          userId,
          z.string().trim().min(1).max(100).parse(title),
        ),
    );
  }
  async members(userId: string, projectId: string): Promise<Member[]> {
    const project = await this.permission(userId, projectId, "members");
    return await Promise.all(
      (
        (await this.db
          .prepare(
            "SELECT user_id,permissions FROM project_members WHERE project_id=?",
          )
          .all(projectId)) as {
          user_id: string;
          permissions: string;
        }[]
      ).map(async (row) => ({
        ...(await this.account(row.user_id)),
        owner: row.user_id === project.ownerId,
        permissions:
          row.user_id === project.ownerId
            ? ownerPermissions
            : permissionsSchema.parse(JSON.parse(row.permissions)),
      })),
    );
  }
  async changeMember(userId: string, projectId: string, input: unknown) {
    const data = z
      .object({ email: emailSchema, permissions: permissionsSchema.nullable() })
      .parse(input);
    return await this.repository.transaction(async () => {
      const project = await this.permission(userId, projectId, "members");
      const target = (await this.db
        .prepare("SELECT id FROM accounts WHERE email_key=?")
        .get(this.repository.privateLookup(data.email))) as
        | {
            id: string;
          }
        | undefined;
      if (!target)
        return fail(
          404,
          "Аккаунт не найден. Участник сначала должен зарегистрироваться в flowbot.",
        );
      if (target.id === project.ownerId)
        return fail(403, "Права владельца проекта нельзя изменить.");
      const current = (await this.db
        .prepare(
          "SELECT permissions FROM project_members WHERE project_id=? AND user_id=?",
        )
        .get(projectId, target.id)) as
        | {
            permissions: string;
          }
        | undefined;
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
        await this.db
          .prepare(
            "INSERT INTO project_members(project_id,user_id,permissions) VALUES(?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET permissions=excluded.permissions",
          )
          .run(projectId, target.id, JSON.stringify(data.permissions));
      else
        await this.db
          .prepare(
            "DELETE FROM project_members WHERE project_id=? AND user_id=?",
          )
          .run(projectId, target.id);
      if (!data.permissions?.edit)
        await this.db
          .prepare("DELETE FROM editor_leases WHERE project_id=? AND user_id=?")
          .run(projectId, target.id);
      return await this.members(userId, projectId);
    });
  }
  private async insertDocument(
    projectId: string,
    flow: Flow,
    publication: Publication | null = null,
  ) {
    assertStructure(flow);
    await validateMediaReferences(this.repository, flow, projectId);
    if (publication)
      await validateMediaReferences(
        this.repository,
        publication.flow,
        projectId,
      );
    await this.db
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
  async documents(userId: string, projectId: string) {
    await this.permission(userId, projectId);
    return (await this.db
      .prepare(
        "SELECT id,title FROM editor_documents WHERE project_id=? ORDER BY rowid",
      )
      .all(projectId)) as {
      id: string;
      title: string;
    }[];
  }
  async createDocument(userId: string, projectId: string, title: unknown) {
    return await this.repository.transaction(async () => {
      await this.permission(userId, projectId, "edit");
      if ((await this.documents(userId, projectId)).length >= 50)
        return fail(422, "В проекте может быть до 50 листов.");
      const flow = emptyFlow(
        randomUUID(),
        z.string().trim().min(1).max(100).parse(title),
      );
      await this.insertDocument(projectId, flow);
      return { id: flow.id, title: flow.title };
    });
  }
  async importLegacy(userId: string, projectId: string, input: unknown) {
    const data = readWorkspace(input);
    return await this.repository.transaction(async () => {
      const project = await this.permission(userId, projectId, "edit");
      if (project.ownerId !== userId || !project.legacyImport)
        return fail(409, "Перенос уже выполнен или недоступен этому проекту.");
      if (
        await this.db
          .prepare(
            "SELECT 1 FROM editor_documents WHERE project_id=? AND revision>0 LIMIT 1",
          )
          .get(projectId)
      )
        return fail(
          409,
          "В проекте уже есть изменения. Исходные данные сохранены в браузере.",
        );
      await this.db
        .prepare("DELETE FROM editor_documents WHERE project_id=?")
        .run(projectId);
      for (const sheet of data.sheets)
        await this.insertDocument(projectId, sheet.flow, sheet.publication);
      await this.db
        .prepare("UPDATE projects SET legacy_import=0 WHERE id=?")
        .run(projectId);
      return { activeId: data.activeSheetId };
    });
  }
  private async documentRow(
    projectId: string,
    documentId: string,
  ): Promise<DocumentRow> {
    const row = (await this.db
      .prepare("SELECT * FROM editor_documents WHERE project_id=? AND id=?")
      .get(projectId, documentId)) as DocumentRow | undefined;
    if (!row) return fail(404, "Лист не найден.");
    return row;
  }
  private async payload(row: DocumentRow) {
    const key = `${row.project_id}:${row.id}`,
      cached = this.documentsCache.get(key);
    // Verify the cached journal head too: a surrounding transaction might have
    // rolled back after this repository read an uncommitted publication.
    const cachedHead =
      cached && cached.revision > row.checkpoint_revision
        ? ((
            (await this.db
              .prepare(
                "SELECT payload FROM editor_events WHERE project_id=? AND document_id=? AND revision=?",
              )
              .get(row.project_id, row.id, cached.revision)) as
              | {
                  payload: string;
                }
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
      : this.repository.decode<{
          flow: Flow;
          publication: Publication | null;
        }>(row.payload, `document:${key}`);
    let revision = usable ? cached.revision : row.checkpoint_revision,
      head = usable ? cached.head : null;
    const events = (await this.db
      .prepare(
        "SELECT revision,payload FROM editor_events WHERE project_id=? AND document_id=? AND revision>? AND revision<=? ORDER BY revision",
      )
      .all(row.project_id, row.id, revision, row.revision)) as {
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
  async history(
    userId: string,
    projectId: string,
    documentId: string,
  ): Promise<HistoryCounts> {
    const rows = (await this.db
      .prepare(
        "SELECT state,count(*) AS amount FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? GROUP BY state",
      )
      .all(projectId, documentId, userId)) as {
      state: string;
      amount: number;
    }[];
    return {
      undo: rows.find((row) => row.state === "applied")?.amount ?? 0,
      redo: rows.find((row) => row.state === "undone")?.amount ?? 0,
    };
  }
  async leases(projectId: string, documentId: string): Promise<BlockLease[]> {
    return await Promise.all(
      (
        (await this.db
          .prepare(
            "SELECT * FROM editor_leases WHERE project_id=? AND document_id=? AND expires_at>? ORDER BY block_id",
          )
          .all(projectId, documentId, Date.now())) as LeaseRow[]
      ).map(async (row) => ({
        blockId: row.block_id,
        userId: row.user_id,
        editorId: row.editor_id,
        name: (await this.account(row.user_id)).name,
        generation: row.generation,
        expiresAt: row.expires_at,
      })),
    );
  }
  async snapshot(
    userId: string,
    projectId: string,
    documentId: string,
    pending: string[] = [],
  ): Promise<DocumentSnapshot> {
    return this.repository.transaction(async () => {
      await this.permission(userId, projectId);
      const row = await this.documentRow(projectId, documentId);
      const acknowledged: string[] = [];
      for (const id of pending.slice(0, 200)) {
        if (
          await this.db
            .prepare(
              "SELECT 1 FROM editor_operations WHERE project_id=? AND document_id=? AND id=? AND actor_id=?",
            )
            .get(projectId, documentId, id, userId)
        )
          acknowledged.push(id);
      }
      return {
        ...structuredClone(await this.payload(row)),
        revision: row.revision,
        leases: await this.leases(projectId, documentId),
        history: await this.history(userId, projectId, documentId),
        acknowledged,
      };
    });
  }
  async exportProject(userId: string, projectId: string) {
    const documents = await this.documents(userId, projectId);
    return {
      schemaVersion: 2,
      activeSheetId: documents[0]?.id,
      sheets: await Promise.all(
        documents.map(async (doc) => ({
          id: doc.id,
          ...structuredClone(
            await this.payload(await this.documentRow(projectId, doc.id)),
          ),
        })),
      ),
    };
  }
  async acquire(
    userId: string,
    projectId: string,
    documentId: string,
    blockId: string,
    editorId: string,
  ) {
    idSchema.parse(blockId);
    z.string().uuid().parse(editorId);
    const result = await this.repository.transaction(async () => {
      await this.permission(userId, projectId, "edit");
      if (
        !(
          await this.payload(await this.documentRow(projectId, documentId))
        ).flow.nodes.some((node) => node.id === blockId)
      )
        return fail(404, "Блок не найден.");
      const existing = (await this.db
        .prepare(
          "SELECT * FROM editor_leases WHERE project_id=? AND document_id=? AND block_id=?",
        )
        .get(projectId, documentId, blockId)) as LeaseRow | undefined;
      if (
        existing &&
        existing.expires_at > Date.now() &&
        (existing.user_id !== userId || existing.editor_id !== editorId)
      )
        return fail(
          423,
          `Блок редактирует ${(await this.account(existing.user_id)).name}.`,
        );
      const token = randomBytes(24).toString("base64url"),
        generation = randomUUID(),
        expiresAt = Date.now() + 30000;
      await this.db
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
        name: (await this.account(userId)).name,
      };
    });
    wake(projectId, documentId);
    return result;
  }
  async renew(
    userId: string,
    projectId: string,
    documentId: string,
    blockId: string,
    editorId: string,
    token: string,
  ) {
    await this.permission(userId, projectId, "edit");
    const result = await this.db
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
  async release(
    userId: string,
    projectId: string,
    documentId: string,
    blockId: string,
    editorId: string,
    token: string,
  ) {
    await this.permission(userId, projectId);
    await this.db
      .prepare(
        "DELETE FROM editor_leases WHERE project_id=? AND document_id=? AND block_id=? AND user_id=? AND editor_id=? AND token=?",
      )
      .run(projectId, documentId, blockId, userId, editorId, token);
    wake(projectId, documentId);
  }
  private async checkChanges(
    userId: string,
    projectId: string,
    documentId: string,
    flow: Flow,
    delta: Delta,
    command: Command,
  ) {
    for (const blockId of touchedBlocks(delta)) {
      const row = (await this.db
        .prepare(
          "SELECT * FROM editor_leases WHERE project_id=? AND document_id=? AND block_id=? AND expires_at>?",
        )
        .get(projectId, documentId, blockId, Date.now())) as
        LeaseRow | undefined;
      const owned =
        row &&
        row.user_id === userId &&
        row.editor_id === command.editorId &&
        row.token === command.tokens[blockId];
      if (row && !owned)
        return fail(
          423,
          `Блок редактирует ${(await this.account(row.user_id)).name}.`,
        );
      if (
        delta.some(
          (change) => change.entity === "field" && change.id === blockId,
        ) &&
        command.kind === "edit" &&
        !owned
      )
        return fail(409, "Перед изменением откройте блок для редактирования.");
    }
    const removedStarts = new Set(
      delta.flatMap((change) =>
        change.entity === "node" &&
        change.before?.kind === "start" &&
        !change.after
          ? [change.id]
          : [],
      ),
    );
    if (
      removedStarts.size &&
      !flow.nodes.some(
        (node) => node.kind === "start" && !removedStarts.has(node.id),
      ) &&
      !delta.some(
        (change) => change.entity === "node" && change.after?.kind === "start",
      )
    )
      return fail(422, "Последний стартовый блок нельзя удалить.");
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
  async command(
    userId: string,
    projectId: string,
    documentId: string,
    input: unknown,
  ): Promise<DocumentEvent> {
    const command = commandSchema.parse(input);
    const signature = digest(
      JSON.stringify({
        kind: command.kind,
        delta: command.delta ?? null,
        groupId: command.groupId ?? null,
      }),
    );
    const result = await this.repository.transaction(async () => {
      await this.permission(userId, projectId, "edit");
      const duplicate = (await this.db
        .prepare(
          "SELECT * FROM editor_operations WHERE project_id=? AND document_id=? AND id=?",
        )
        .get(projectId, documentId, command.operationId)) as
        OperationRow | undefined;
      if (duplicate) {
        if (duplicate.actor_id !== userId || duplicate.signature !== signature)
          return fail(409, "Идентификатор операции уже использован.");
        const event = this.repository.decode<DocumentEvent>(
          duplicate.payload,
          `operation:${projectId}:${documentId}:${command.operationId}`,
        );
        return {
          ...event,
          history: await this.history(userId, projectId, documentId),
        };
      }
      const row = await this.documentRow(projectId, documentId),
        payload = await this.payload(row);
      let historyRow: HistoryRow | undefined;
      let delta = command.delta ?? [];
      if (command.kind === "undo" || command.kind === "redo") {
        historyRow = (await this.db
          .prepare(
            `SELECT * FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? AND state=? ORDER BY seq ${command.kind === "undo" ? "DESC" : "ASC"} LIMIT 1`,
          )
          .get(
            projectId,
            documentId,
            userId,
            command.kind === "undo" ? "applied" : "undone",
          )) as HistoryRow | undefined;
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
      await this.checkChanges(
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
      await validateMediaReferences(
        this.repository,
        {
          nodes: flow.nodes.filter((node) =>
            delta.some(
              (change) =>
                change.id === node.id &&
                (change.entity === "node" ||
                  (change.entity === "field" && change.field === "attachment")),
            ),
          ),
        },
        projectId,
      );
      const nextRevision = row.revision + 1;
      if (nextRevision % 25 === 0)
        await this.db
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
        await this.db
          .prepare(
            "UPDATE editor_documents SET title=?,revision=? WHERE project_id=? AND id=?",
          )
          .run(flow.title, nextRevision, projectId, documentId);
      await this.db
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
        await this.db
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
        await this.db
          .prepare(
            "DELETE FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? AND state='undone'",
          )
          .run(projectId, documentId, userId);
        const previous = (await this.db
          .prepare(
            "SELECT * FROM editor_history WHERE project_id=? AND document_id=? AND user_id=? ORDER BY seq DESC LIMIT 1",
          )
          .get(projectId, documentId, userId)) as HistoryRow | undefined;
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
            await this.db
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
            await this.db
              .prepare("DELETE FROM editor_history WHERE seq=?")
              .run(previous.seq);
        } else
          await this.db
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
        await this.db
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
        history: await this.history(userId, projectId, documentId),
      };
      const encoded = this.repository.encode(
        event,
        `operation:${projectId}:${documentId}:${command.operationId}`,
      );
      await this.db
        .prepare("INSERT INTO editor_operations VALUES(?,?,?,?,?,?)")
        .run(
          projectId,
          documentId,
          command.operationId,
          userId,
          signature,
          encoded,
        );
      await this.db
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
  async events(
    userId: string,
    projectId: string,
    documentId: string,
    since: number,
  ): Promise<DocumentEvent[]> {
    await this.permission(userId, projectId);
    return (
      (await this.db
        .prepare(
          "SELECT revision,payload FROM editor_events WHERE project_id=? AND document_id=? AND revision>? ORDER BY revision LIMIT 200",
        )
        .all(projectId, documentId, since)) as {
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
  async savePublication(
    userId: string,
    projectId: string,
    documentId: string,
    publication: Publication,
  ) {
    const event = await this.repository.transaction(async () => {
      await this.permission(userId, projectId, "publish");
      const row = await this.documentRow(projectId, documentId),
        payload = await this.payload(row);
      const event: DocumentEvent = {
        revision: row.revision + 1,
        operationId: randomUUID(),
        actorId: userId,
        delta: [],
        history: await this.history(userId, projectId, documentId),
        publication,
      };
      await this.db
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
      await this.db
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
