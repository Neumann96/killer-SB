import { randomUUID } from "node:crypto";
import {
  CodeError,
  checkCodeValue,
  safeCodeVariableName,
  codeString as str,
  type CodeValue as V,
  type CodeVariables,
} from "@killer-sb/domain/code";
import { LocalRepository, type Job } from "./index";

export class CodeDataBusy extends Error {}
export const codeControlFunctions = [
  "pause_bot",
  "delete_pended_messages_from_list",
];
export const codeDataFunctions = [
  "get_client_var",
  "get_client_vars",
  "set_client_var",
  "set_client_vars",
  "create_list",
  "create_list_if_not_exist",
  "add_to_list",
  "move_to_list",
  "remove_from_list",
  "remove_list_from_project",
  "remove_label_from_project",
  "clear_list",
  "list_size",
  "lists_joint_count",
  "inlist",
  "some_client_in_list",
  "get_all_client_list_ids",
  "random_list_member",
  "count_occurrences",
  "create_label",
  "create_label_if_not_exist",
  "add_label",
  "remove_label",
  "has_label",
  "remove_label_everywhere",
  "count_of_clients_with_label",
  "get_all_client_labels",
  "get_all_client_label_ids",
  "remove_multiple_client_labels",
  "has_client_multiple_labels",
  "find_clients_by_multiple_labels",
];
function obj(v: V): CodeVariables {
  const data = parseCodeJson(v);
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new CodeError("Ожидается словарь");
  checkCodeValue(data);
  return data;
}
function arr(v: V): V[] {
  const data = parseCodeJson(v);
  if (!Array.isArray(data)) throw new CodeError("Ожидается массив");
  checkCodeValue(data);
  return data;
}
export function parseCodeJson(value: V): V {
  try {
    return typeof value === "string"
      ? checkCodeValue(JSON.parse(value))
      : value;
  } catch (error) {
    if (error instanceof CodeError) throw error;
    throw new CodeError("Некорректный JSON");
  }
}
export async function contactCodeLabels(
  repo: LocalRepository,
  botId: string,
  userId: number,
): Promise<string[]> {
  const scope = (await repo.bot(botId))?.project_id ?? `legacy:${botId}`;
  const rows = await repo.db
    .prepare(
      "SELECT c.id,c.payload FROM code_collections c JOIN code_memberships m ON m.collection_id=c.id WHERE c.project_id=? AND c.kind='label' AND m.bot_id=? AND m.contact_key=?",
    )
    .all(scope, botId, repo.sessionKey(botId, userId));
  return rows.map(
    (row) =>
      repo.decode<{ name: string }>(row.payload, `collection:${row.id}`).name,
  );
}
/** Migrate only a touched contact, once. Memberships become the shared source of truth. */
export async function migrateContactLabels(
  repo: LocalRepository,
  job: Job,
  userId: number,
  tags: string[],
): Promise<void> {
  const inserted = await repo.db
    .prepare("INSERT OR IGNORE INTO code_tag_migrations VALUES(?,?)")
    .run(job.bot_id, repo.sessionKey(job.bot_id, userId));
  if (!inserted.changes) return;
  for (const tag of tags) {
    await codeDataEffect(repo, job, "create_label_if_not_exist", [tag], userId);
    await codeDataEffect(repo, job, "add_label", [tag], userId);
  }
}
/** Invoked in the same transaction as its effect receipt. */
export async function codeDataEffect(
  repo: LocalRepository,
  job: Job,
  name: string,
  args: V[],
  currentId: number,
): Promise<V> {
  const bot = await repo.bot(job.bot_id),
    scope = bot?.project_id ?? `legacy:${job.bot_id}`;
  if (name === "pause_bot") {
    const minutes = Number(args[0]);
    if (args.length !== 1 || !Number.isFinite(minutes) || minutes < 0)
      throw new CodeError("pause_bot: число минут от 0");
    await repo.db
      .prepare(
        "INSERT INTO code_pauses VALUES(?,?,?) ON CONFLICT(bot_id,contact_key) DO UPDATE SET until_at=excluded.until_at",
      )
      .run(
        job.bot_id,
        repo.sessionKey(job.bot_id, currentId),
        Date.now() + minutes * 60000,
      );
    return true;
  }
  if (name === "delete_pended_messages_from_list") {
    const ids = arr(args[0]);
    await repo.db
      .prepare(
        "UPDATE jobs SET state='cancelled' WHERE bot_id=? AND session_id=? AND id<>? AND state='pending' AND node_id IN (SELECT value FROM json_each(?))",
      )
      .run(job.bot_id, job.session_id, job.id, JSON.stringify(ids));
    return true;
  }
  const contact = (id: V | undefined) => {
    const n = id == null ? currentId : Number(id);
    if (!Number.isSafeInteger(n))
      throw new CodeError("client_id: числовой Telegram ID");
    return { id: n, key: repo.sessionKey(job.bot_id, n) };
  };
  if (name.includes("client_var")) {
    const target = contact(args[0]),
      aad = `code-contact:${job.bot_id}:${target.key}`;
    const row = await repo.db
      .prepare(
        "SELECT payload,owner_job FROM code_contacts WHERE bot_id=? AND contact_key=?",
      )
      .get(job.bot_id, target.key);
    const values: CodeVariables = row ? repo.decode(row.payload, aad) : {};
    if (name.startsWith("get")) {
      if (name === "get_client_var")
        return Object.hasOwn(values, str(args[1]))
          ? values[str(args[1])]
          : null;
      return Object.fromEntries(
        arr(args[1]).map((k) => [
          safeCodeVariableName(str(k)),
          Object.hasOwn(values, str(k)) ? values[str(k)] : null,
        ]),
      );
    }
    if (row?.owner_job && row.owner_job !== job.id) {
      const owner = await repo.db
        .prepare("SELECT state FROM jobs WHERE id=?")
        .get(row.owner_job);
      if (owner && ["running", "pending", "sending"].includes(owner.state))
        throw new CodeDataBusy();
    }
    const patch =
      name === "set_client_var"
        ? { [safeCodeVariableName(str(args[1]))]: args[2] ?? null }
        : obj(args[1]);
    for (const key of Object.keys(patch)) safeCodeVariableName(key);
    Object.assign(values, patch);
    checkCodeValue(values);
    if (Object.keys(values).length > 200)
      throw new CodeError("Не более 200 переменных");
    await repo.db
      .prepare(
        "INSERT INTO code_contacts VALUES(?,?,?,NULL) ON CONFLICT(bot_id,contact_key) DO UPDATE SET payload=excluded.payload",
      )
      .run(job.bot_id, target.key, repo.encode(values, aad));
    return true;
  }
  const label = name.includes("label"),
    kind = label ? "label" : "list";
  const get = async (v: V, byName = label) => {
    const row = byName
      ? await repo.db
          .prepare(
            "SELECT id,payload FROM code_collections WHERE project_id=? AND kind=? AND name_key=?",
          )
          .get(
            scope,
            kind,
            repo.privateLookup(`collection:${scope}:${kind}:${str(v)}`),
          )
      : await repo.db
          .prepare(
            "SELECT id,payload FROM code_collections WHERE project_id=? AND kind=? AND id=?",
          )
          .get(scope, kind, str(v));
    if (!row) throw new CodeError("Список или метка не найдены в этом проекте");
    return row;
  };
  const create = async (title: V) => {
    const value = str(title).trim();
    if (!value || value.length > 100)
      throw new CodeError("Название списка/метки от 1 до 100 символов");
    const key = repo.privateLookup(`collection:${scope}:${kind}:${value}`);
    const old = await repo.db
      .prepare(
        "SELECT id FROM code_collections WHERE project_id=? AND kind=? AND name_key=?",
      )
      .get(scope, kind, key);
    if (old) return old.id as string;
    const id = randomUUID();
    await repo.db
      .prepare("INSERT INTO code_collections VALUES(?,?,?,?,?)")
      .run(
        id,
        scope,
        kind,
        key,
        repo.encode({ name: value }, `collection:${id}`),
      );
    return id;
  };
  if (name.startsWith("create_")) return create(args[0]);
  const target = contact(args[1]);
  if (
    name === "get_all_client_labels" ||
    name === "get_all_client_label_ids" ||
    name === "get_all_client_list_ids"
  ) {
    const t = contact(args[0]);
    const rows = await repo.db
      .prepare(
        "SELECT c.id,c.payload FROM code_collections c JOIN code_memberships m ON m.collection_id=c.id WHERE c.project_id=? AND c.kind=? AND m.bot_id=? AND m.contact_key=?",
      )
      .all(scope, kind, job.bot_id, t.key);
    return name === "get_all_client_labels"
      ? Object.fromEntries(
          rows.map((r) => [
            r.id,
            repo.decode<{ name: string }>(r.payload, `collection:${r.id}`).name,
          ]),
        )
      : rows.map((r) => r.id);
  }
  if (
    [
      "lists_joint_count",
      "find_clients_by_multiple_labels",
      "has_client_multiple_labels",
      "remove_multiple_client_labels",
    ].includes(name)
  ) {
    const ids = [
      ...new Set(
        await Promise.all(
          arr(args[0]).map(
            async (v) => (await get(v, label && Boolean(args[1]))).id as string,
          ),
        ),
      ),
    ];
    if (name === "lists_joint_count")
      return (
        await repo.db
          .prepare(
            "SELECT COUNT(*) AS count FROM (SELECT bot_id,contact_key FROM code_memberships WHERE collection_id IN (SELECT value FROM json_each(?)) GROUP BY bot_id,contact_key) AS members",
          )
          .get(JSON.stringify(ids))
      ).count;
    if (name === "has_client_multiple_labels")
      return (
        ids.length === 0 ||
        (
          await repo.db
            .prepare(
              "SELECT COUNT(*) AS count FROM code_memberships WHERE bot_id=? AND contact_key=? AND collection_id IN (SELECT value FROM json_each(?))",
            )
            .get(job.bot_id, contact(undefined).key, JSON.stringify(ids))
        ).count === ids.length
      );
    if (name === "remove_multiple_client_labels") {
      let removed = 0;
      for (const id of ids)
        removed += (
          await repo.db
            .prepare(
              "DELETE FROM code_memberships WHERE collection_id=? AND bot_id=? AND contact_key=?",
            )
            .run(id, job.bot_id, contact(undefined).key)
        ).changes;
      return removed;
    }
    const rows = await repo.db
      .prepare(
        "SELECT bot_id,contact_key,MIN(collection_id) AS collection_id FROM code_memberships WHERE collection_id IN (SELECT value FROM json_each(?)) GROUP BY bot_id,contact_key HAVING COUNT(*)=? LIMIT 1001",
      )
      .all(JSON.stringify(ids), ids.length);
    if (rows.length > 1000)
      throw new CodeError("Результат больше 1000 клиентов: сузьте набор меток");
    return Promise.all(
      rows.map(async (row) => {
        const r = await repo.db
          .prepare(
            "SELECT payload FROM code_memberships WHERE collection_id=? AND bot_id=? AND contact_key=?",
          )
          .get(row.collection_id, row.bot_id, row.contact_key);
        return repo.decode<{ id: number }>(
          r.payload,
          `membership:${row.collection_id}:${row.bot_id}:${row.contact_key}`,
        ).id;
      }),
    );
  }
  if (name === "count_occurrences")
    return arr(args[0]).filter(
      (x) => JSON.stringify(x) === JSON.stringify(args[1]),
    ).length;
  if (name === "has_label")
    return Boolean(
      await repo.db
        .prepare(
          "SELECT 1 AS found FROM code_collections c JOIN code_memberships m ON c.id=m.collection_id WHERE c.project_id=? AND c.kind='label' AND c.name_key=? AND m.bot_id=? AND m.contact_key=?",
        )
        .get(
          scope,
          repo.privateLookup(`collection:${scope}:label:${str(args[0])}`),
          job.bot_id,
          target.key,
        ),
    );
  const collection = await get(
      args[0],
      label && name !== "remove_label_from_project",
    ),
    id = collection.id;
  if (
    name === "add_label" ||
    name === "add_to_list" ||
    name === "move_to_list"
  ) {
    if (name === "move_to_list")
      await repo.db
        .prepare(
          "DELETE FROM code_memberships WHERE bot_id=? AND contact_key=? AND collection_id IN (SELECT id FROM code_collections WHERE project_id=? AND kind='list')",
        )
        .run(job.bot_id, target.key, scope);
    await repo.db
      .prepare("INSERT OR IGNORE INTO code_memberships VALUES(?,?,?,?)")
      .run(
        id,
        job.bot_id,
        target.key,
        repo.encode(
          { id: target.id },
          `membership:${id}:${job.bot_id}:${target.key}`,
        ),
      );
    return true;
  }
  if (name === "remove_label" || name === "remove_from_list") {
    await repo.db
      .prepare(
        "DELETE FROM code_memberships WHERE collection_id=? AND bot_id=? AND contact_key=?",
      )
      .run(id, job.bot_id, target.key);
    return true;
  }
  if (
    name === "inlist" ||
    name === "some_client_in_list" ||
    name === "has_label"
  )
    return Boolean(
      await repo.db
        .prepare(
          "SELECT 1 AS found FROM code_memberships WHERE collection_id=? AND bot_id=? AND contact_key=?",
        )
        .get(id, job.bot_id, target.key),
    );
  if (name === "list_size" || name === "count_of_clients_with_label")
    return (
      await repo.db
        .prepare(
          "SELECT COUNT(*) AS count FROM code_memberships WHERE collection_id=?",
        )
        .get(id)
    ).count;
  if (name === "random_list_member") {
    const total = (
      await repo.db
        .prepare(
          "SELECT COUNT(*) AS count FROM code_memberships WHERE collection_id=?",
        )
        .get(id)
    ).count;
    if (!total) return null;
    const r = await repo.db
      .prepare(
        "SELECT bot_id,contact_key,payload FROM code_memberships WHERE collection_id=? ORDER BY bot_id,contact_key LIMIT 1 OFFSET ?",
      )
      .get(id, Math.floor(Math.random() * total));
    return r
      ? repo.decode<{ id: number }>(
          r.payload,
          `membership:${id}:${r.bot_id}:${r.contact_key}`,
        ).id
      : null;
  }
  if (
    [
      "clear_list",
      "remove_label_everywhere",
      "remove_list_from_project",
      "remove_label_from_project",
    ].includes(name)
  ) {
    if (
      name.includes("from_project") &&
      !args[1] &&
      (await repo.db
        .prepare(
          "SELECT 1 AS found FROM code_memberships WHERE collection_id=? LIMIT 1",
        )
        .get(id))
    )
      throw new CodeError(
        "Нельзя удалить непустой список/метку без clear_list=True",
      );
    await repo.db
      .prepare("DELETE FROM code_memberships WHERE collection_id=?")
      .run(id);
    if (name.includes("from_project"))
      await repo.db
        .prepare("DELETE FROM code_collections WHERE id=? AND project_id=?")
        .run(id, scope);
    return true;
  }
  throw new CodeError(`Неизвестная функция данных «${name}»`);
}
