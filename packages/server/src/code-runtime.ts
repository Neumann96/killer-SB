import { randomBytes } from "node:crypto";
import {
  executeCode,
  CodeError,
  checkCodeValue,
  codeString,
  type CodeValue,
  type CodeVariables,
} from "@killer-sb/domain/code";
import {
  createCodeFunctions,
  codeDateVariables,
} from "@killer-sb/domain/code-functions";
import { LocalRepository, type Job, type Session } from "./index";
import { TelegramClient, TelegramError } from "./telegram";
import {
  telegramCodeRequest,
  validateTelegramCodeRequest,
} from "./code-telegram";
import { telegramApiParameters } from "@killer-sb/domain/telegram-api-parameters";
import {
  codeDataEffect,
  codeDataFunctions,
  codeControlFunctions,
  CodeDataBusy,
  parseCodeJson,
} from "./code-data";
import {
  lastTelegramMessage,
  rememberTelegramMessage,
} from "./code-message-history";
import { codeLinkEffect, codeLinkFunctions } from "./code-links";
import { codeArtifactEffect, codeArtifactFunctions } from "./code-artifacts";
import type { MediaStore } from "./media";
import { prepareCodeUploads } from "./code-uploads";
import { rememberCodeInvoice } from "./code-payments";
import { rememberPollContext } from "./telegram-events";
import { safeCodeVariableName } from "@killer-sb/domain/code";
import {
  codeProjectScope,
  readCodeProject,
  claimCodeProject,
  activeCodeOwner,
} from "./code-project";

type Execution = {
  now: number;
  seed: number;
  initial: CodeVariables;
  results: { name: string; args: CodeValue[]; result: CodeValue }[];
  completed?: CodeVariables;
  initialLastMessage?: number | null;
  projectInitial?: CodeVariables;
};
class Suspension {
  constructor(
    readonly name: string,
    readonly args: CodeValue[],
  ) {}
}
export function sessionCodeVariables(
  session: Session,
  now = Date.now(),
  project: CodeVariables = {},
): CodeVariables {
  const zone =
    typeof session.variables?.timezone === "string"
      ? session.variables.timezone
      : typeof project.timezone === "string"
        ? project.timezone
        : "UTC";
  return {
    ...project,
    ...Object.fromEntries(
      Object.entries(project).map(([key, value]) => [`project.${key}`, value]),
    ),
    ...session.variables,
    ...codeDateVariables(now, zone),
    ...session.eventVariables,
    name: session.variables?.name ?? session.firstName,
    first_name: session.variables?.name ?? session.firstName,
    username: session.variables?.username ?? session.username,
    platform_id: session.chatId,
    client_id: session.eventVariables?.user_id ?? session.chatId,
    tg_request: session.telegramUpdate ?? null,
    last_message_id: session.lastMessageId ?? null,
  };
}
/** One journalled effect per worker turn; successful effects are replayed from encrypted storage. */
export async function executeJobCode(
  repo: LocalRepository,
  job: Job,
  session: Session,
  source: string,
  apiFor: (id: string) => Promise<TelegramClient> | TelegramClient,
  mediaStore?: MediaStore,
): Promise<boolean> {
  if (!source.trim()) return true;
  const aad = `code:${job.id}`;
  const subject =
    typeof session.eventVariables?.user_id === "number"
      ? session.eventVariables.user_id
      : session.chatId;
  const contactKey = repo.sessionKey(job.bot_id, subject),
    contactAad = `code-contact:${job.bot_id}:${contactKey}`;
  let initial: CodeVariables = session.variables ?? {};
  const acquired = await repo.transaction(async () => {
    const contact = await repo.db
      .prepare(
        "SELECT payload,owner_job FROM code_contacts WHERE bot_id=? AND contact_key=?",
      )
      .get(job.bot_id, contactKey);
    if (contact?.owner_job && contact.owner_job !== job.id) {
      if (await activeCodeOwner(repo, contact.owner_job)) {
        await repo.db
          .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
          .run(Date.now() + 250, job.id);
        return false;
      }
    }
    if (contact) initial = repo.decode(contact.payload, contactAad);
    await repo.db
      .prepare(
        "INSERT INTO code_contacts VALUES(?,?,?,?) ON CONFLICT(bot_id,contact_key) DO UPDATE SET owner_job=excluded.owner_job",
      )
      .run(job.bot_id, contactKey, repo.encode(initial, contactAad), job.id);
    return true;
  });
  if (!acquired) return false;
  const projectScope = await codeProjectScope(repo, job.bot_id),
    usesProject = /(?:project|проект)\s*\./u.test(source);
  if (usesProject && !(await claimCodeProject(repo, job, projectScope)))
    return false;
  const projectInitial = await readCodeProject(repo, projectScope);
  const row = await repo.db
    .prepare("SELECT payload FROM code_executions WHERE job_id=?")
    .get(job.id);
  const state: Execution = row
    ? repo.decode(row.payload, aad)
    : {
        now: Date.now(),
        seed: randomBytes(4).readUInt32BE(),
        initial,
        results: [],
        initialLastMessage: await lastTelegramMessage(
          repo,
          job.bot_id,
          session.chatId,
        ),
        projectInitial,
      };
  if (state.completed) {
    session.variables = state.completed;
    await repo.db
      .prepare(
        "UPDATE code_contacts SET owner_job=NULL WHERE bot_id=? AND contact_key=? AND owner_job=?",
      )
      .run(job.bot_id, contactKey, job.id);
    await repo.db
      .prepare(
        "UPDATE code_projects SET owner_job=NULL WHERE project_id=? AND owner_job=?",
      )
      .run(projectScope, job.id);
    return true;
  }
  const save = () =>
    repo.db
      .prepare(
        "INSERT INTO code_executions VALUES(?,?) ON CONFLICT(job_id) DO UPDATE SET payload=excluded.payload",
      )
      .run(job.id, repo.encode(state, aad));
  await save();
  let seed = state.seed,
    cursor = 0;
  let lastMessage = state.initialLastMessage ?? null;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const zone =
    typeof state.initial.timezone === "string"
      ? state.initial.timezone
      : typeof state.projectInitial?.timezone === "string"
        ? state.projectInitial.timezone
        : "UTC";
  const builtins = sessionCodeVariables(
    { ...session, variables: {} },
    state.now,
  );
  Object.assign(builtins, codeDateVariables(state.now, zone));
  const profileDefaults: CodeVariables = {
    name: builtins.name,
    first_name: builtins.first_name,
    username: builtins.username,
  };
  delete builtins.name;
  delete builtins.first_name;
  delete builtins.username;
  builtins.last_message_id = state.initialLastMessage ?? null;
  try {
    const projectValues = state.projectInitial ?? {};
    const scopedProject = Object.fromEntries(
      Object.entries(projectValues).map(([k, v]) => [`project.${k}`, v]),
    );
    const resultVars = executeCode(
      source,
      { ...(usesProject ? scopedProject : {}), ...state.initial },
      {
        defaults: { ...projectValues, ...scopedProject, ...profileDefaults },
        functions: createCodeFunctions({ now: state.now, zone, random }),
        builtins,
        external: (name, args, variables) => {
          if (name === "set_client_name") {
            if (args.length !== 1)
              throw new CodeError("set_client_name: одно имя");
            variables.name = codeString(args[0]);
            return true;
          }
          if (name === "tg_get_top" || name === "tg_get_user_info") {
            const data =
              variables["project.tg_thanks_score_data"] ??
              variables.tg_thanks_score_data ??
              projectValues.tg_thanks_score_data;
            const parsed = typeof data === "string" ? JSON.parse(data) : data;
            const entries: CodeVariables[] =
              parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? Object.entries(parsed)
                    .filter(
                      ([key, v]) =>
                        /^\d+$/.test(key) &&
                        v &&
                        typeof v === "object" &&
                        !Array.isArray(v) &&
                        !(v as CodeVariables).banned,
                    )
                    .map(
                      ([id, v]) =>
                        ({ id, ...(v as CodeVariables) }) as CodeVariables,
                    )
                    .sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0))
                : [];
            if (name === "tg_get_user_info") {
              const place = entries.findIndex((e) => Number(e.id) === subject);
              return place < 0
                ? { score: 0, place: 0, name: session.firstName }
                : {
                    score: entries[place].score ?? 0,
                    place: place + 1,
                    name: entries[place].name ?? session.firstName,
                  };
            }
            const selected = entries.slice(
              Math.max(0, Number(args[1] ?? 0)),
              Math.max(0, Number(args[1] ?? 0)) +
                Math.min(1000, Math.max(0, Number(args[0] ?? 1000))),
            );
            return args[2]
              ? selected
                  .map(
                    (v, i) =>
                      `${i + 1 + Number(args[1] ?? 0)}. ${codeString(v.name ?? v.user_name ?? v.id)}${codeString(args[3] ?? " — ")}${codeString(v.score ?? 0)}`,
                  )
                  .join("\n")
              : selected;
          }
          if (name === "last_message_id") {
            if (args.length)
              throw new CodeError("last_message_id вызывается без аргументов");
            return lastMessage;
          }
          if (name === "remove_last_message") {
            if (args.length)
              throw new CodeError(
                "remove_last_message вызывается без аргументов",
              );
            if (lastMessage == null) return null;
            name = "tg_delete_message";
            args = [session.chatId, lastMessage];
          }
          const targetId = Number(args[0]);
          if (
            [
              "get_client_var",
              "get_client_vars",
              "set_client_var",
              "set_client_vars",
            ].includes(name) &&
            targetId === subject
          ) {
            const keys = name.endsWith("vars")
              ? typeof args[1] === "string"
                ? parseCodeJson(args[1])
                : args[1]
              : null;
            if (name.startsWith("get")) {
              const get = (key: string) =>
                Object.hasOwn(builtins, key)
                  ? builtins[key]
                  : Object.hasOwn(variables, key)
                    ? variables[key]
                    : null;
              if (name === "get_client_var") return get(codeString(args[1]));
              if (!Array.isArray(keys))
                throw new CodeError("get_client_vars: ожидается массив имён");
              return Object.fromEntries(
                keys.map((k) => [
                  safeCodeVariableName(codeString(k)),
                  get(codeString(k)),
                ]),
              );
            }
            const patch =
              name === "set_client_var"
                ? {
                    [safeCodeVariableName(codeString(args[1]))]:
                      args[2] ?? null,
                  }
                : keys;
            if (!patch || typeof patch !== "object" || Array.isArray(patch))
              throw new CodeError("set_client_vars: ожидается словарь");
            for (const [key, value] of Object.entries(patch)) {
              safeCodeVariableName(key);
              if (Object.hasOwn(builtins, key))
                throw new CodeError(
                  "Служебная переменная доступна только для чтения",
                );
              variables[key] = checkCodeValue(value);
            }
            checkCodeValue(variables);
            return true;
          }
          if (name === "unpack_list") {
            const values =
                typeof args[0] === "string" ? parseCodeJson(args[0]) : args[0],
              prefix = codeString(args[1]);
            if (
              !Array.isArray(values) ||
              !/^\p{L}[\p{L}\p{N}_]*$/u.test(prefix)
            )
              throw new CodeError("unpack_list: массив и префикс имени");
            values.forEach((value, i) => {
              const key = safeCodeVariableName(`${prefix}${i + 1}`);
              if (Object.hasOwn(builtins, key))
                throw new CodeError(
                  "Служебная переменная доступна только для чтения",
                );
              variables[key] = value;
            });
            checkCodeValue(variables);
            return null;
          }
          if (cursor >= 64)
            throw new CodeError("Не более 64 внешних функций на один блок");
          const recorded = state.results[cursor++];
          if (recorded) {
            if (
              recorded.name !== name ||
              JSON.stringify(recorded.args) !== JSON.stringify(args)
            )
              throw new CodeError("Журнал выполнения не совпал с программой");
            const sent =
              recorded.result &&
              typeof recorded.result === "object" &&
              !Array.isArray(recorded.result)
                ? recorded.result.result
                : null;
            const message = Array.isArray(sent) ? sent.at(-1) : sent;
            if (
              message &&
              typeof message === "object" &&
              !Array.isArray(message) &&
              typeof message.message_id === "number"
            )
              lastMessage = message.message_id;
            return recorded.result;
          }
          throw new Suspension(name, args);
        },
      },
    );
    const completed = Object.fromEntries(
      Object.entries(resultVars).filter(([key]) => !key.startsWith("project.")),
    );
    await repo.transaction(async () => {
      const current = await repo.session(job.session_id);
      if (current?.runId !== job.run_id || current.step !== job.step) return;
      state.completed = completed;
      await save();
      current.variables = completed;
      session.variables = completed;
      await repo.putSession(job.session_id, job.bot_id, current);
      await repo.db
        .prepare(
          "UPDATE code_contacts SET payload=?,owner_job=NULL WHERE bot_id=? AND contact_key=? AND owner_job=?",
        )
        .run(
          repo.encode(completed, contactAad),
          job.bot_id,
          contactKey,
          job.id,
        );
      if (usesProject) {
        const nextProject = Object.fromEntries(
          Object.entries(resultVars)
            .filter(([key]) => key.startsWith("project."))
            .map(([key, v]) => [key.slice(8), v]),
        );
        await repo.db
          .prepare(
            "UPDATE code_projects SET payload=?,owner_job=NULL WHERE project_id=? AND owner_job=?",
          )
          .run(
            repo.encode(nextProject, `code-project:${projectScope}`),
            projectScope,
            job.id,
          );
      }
    });
    return true;
  } catch (error) {
    if (!(error instanceof Suspension)) throw error;
    const { name, args } = error;
    let result: CodeValue;
    if (codeArtifactFunctions.includes(name)) {
      result = await codeArtifactEffect(
        repo,
        job.bot_id,
        name,
        args,
        mediaStore,
      );
      checkCodeValue(result);
      state.results.push({ name, args, result });
      await repo.transaction(async () => {
        await save();
        await repo.db
          .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
          .run(Date.now(), job.id);
      });
      return false;
    }
    if (
      codeDataFunctions.includes(name) ||
      codeLinkFunctions.includes(name) ||
      codeControlFunctions.includes(name)
    ) {
      const index = state.results.length;
      try {
        await repo.transaction(async () => {
          const value = codeLinkFunctions.includes(name)
            ? await codeLinkEffect(
                repo,
                job.bot_id,
                session,
                name,
                args,
                state.now,
                zone,
              )
            : await codeDataEffect(repo, job, name, args, subject);
          checkCodeValue(value);
          state.results[index] = { name, args, result: value };
          await save();
          await repo.db
            .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
            .run(Date.now(), job.id);
        });
      } catch (error) {
        if (error instanceof CodeDataBusy)
          throw new CodeError(
            "Переменные другого клиента сейчас изменяются. Повторите блок после завершения его исполнения.",
          );
        throw error;
      }
      return false;
    }
    {
      const request = telegramCodeRequest(name, args, state.now);
      if (!request) throw new CodeError(`Неизвестная функция «${name}»`);
      if (
        session.eventVariables?.business_connection_id &&
        telegramApiParameters[request.method]?.fields.includes(
          "business_connection_id",
        ) &&
        request.params.business_connection_id == null
      )
        request.params.business_connection_id =
          session.eventVariables.business_connection_id;
      if (
        session.eventVariables?.message_thread_id &&
        telegramApiParameters[request.method]?.fields.includes(
          "message_thread_id",
        ) &&
        request.params.message_thread_id == null
      )
        request.params.message_thread_id =
          session.eventVariables.message_thread_id;
      validateTelegramCodeRequest(request);
      let botId = job.bot_id;
      if (request.bot) {
        const original = await repo.bot(job.bot_id);
        const selected = await repo.db
          .prepare(
            "SELECT id FROM bots WHERE project_id=? AND (id=? OR username=? OR name=?)",
          )
          .get(
            original?.project_id,
            request.bot,
            request.bot.replace(/^@/, ""),
            request.bot,
          );
        if (!selected)
          throw new CodeError(
            "Укажите ID, имя или username подключённого бота этого проекта. Токены в Код не передаются.",
          );
        botId = selected.id;
      }
      const target = request.params.chat_id;
      const targetKey =
        typeof target === "number" ||
        (typeof target === "string" && /^-?\d+$/.test(target))
          ? repo.sessionKey(botId, Number(target))
          : target == null
            ? `code-rpc:${botId}:${job.id}:${state.results.length}`
            : `code-target:${botId}:${codeString(target)}`;
      const selectedBot = await repo.bot(botId);
      if (selectedBot?.cooldown && selectedBot.cooldown > Date.now()) {
        await repo.db
          .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
          .run(selectedBot.cooldown, job.id);
        return false;
      }
      const due = await repo.transaction(() =>
        repo.reserve(botId, targetKey, Date.now()),
      );
      if (due > Date.now()) {
        await repo.db
          .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
          .run(due, job.id);
        return false;
      }
      const upload = await prepareCodeUploads(
        repo,
        botId,
        request.method,
        request.params,
        mediaStore,
      );
      if (request.method === "sendInvoice")
        await rememberCodeInvoice(repo, botId, request.params);
      await repo.db
        .prepare("UPDATE jobs SET state='sending' WHERE id=?")
        .run(job.id);
      const current = await repo.session(job.session_id);
      if (current?.runId !== job.run_id || current.step !== job.step) {
        await repo.db
          .prepare("UPDATE jobs SET state='cancelled' WHERE id=?")
          .run(job.id);
        await repo.db
          .prepare("UPDATE code_contacts SET owner_job=NULL WHERE owner_job=?")
          .run(job.id);
        await repo.db
          .prepare("UPDATE code_projects SET owner_job=NULL WHERE owner_job=?")
          .run(job.id);
        return false;
      }
      let response: CodeValue;
      try {
        const api = await apiFor(botId);
        response = Object.keys(upload.files).length
          ? await api.uploadFiles<CodeValue>(
              request.method,
              upload.params,
              upload.files,
            )
          : await api.call<CodeValue>(request.method, request.params);
      } catch (error) {
        if (error instanceof TelegramError)
          error.context = {
            botId,
            privateDelivery:
              botId === job.bot_id &&
              Number(request.params.chat_id) === session.chatId &&
              session.chatId > 0 &&
              !request.params.business_connection_id &&
              /^(send|copyMessage|forwardMessage)/.test(request.method),
          };
        throw error;
      }
      if (request.method === "sendPoll")
        await rememberPollContext(repo, botId, response, {
          ...session,
          chatId: Number(request.params.chat_id),
        });
      if (typeof request.params.chat_id === "number")
        await rememberTelegramMessage(
          repo,
          botId,
          request.params.chat_id,
          response,
        );
      result = request.result
        ? request.result(response)
        : { ok: true, result: response };
    }
    checkCodeValue(result);
    state.results.push({ name, args, result });
    await repo.transaction(async () => {
      await save();
      await repo.db
        .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
        .run(Date.now(), job.id);
    });
    return false;
  }
}
