import { randomBytes } from "node:crypto";
import { createCodeFunctions } from "@killer-sb/domain/code-functions";
import {
  CodeError,
  codeString as str,
  type CodeValue as V,
} from "@killer-sb/domain/code";
import { LocalRepository, type Session } from "./index";
import { routeTelegramEvent } from "./telegram-events";
export const codeLinkFunctions = [
  "proxy",
  "proxy_date",
  "proxy_timeout",
  "short",
  "short_date",
  "short_timeout",
  "remove_links",
  "remove_one_time_links",
  "remove_timer_links",
];
type LinkData = {
  url: string;
  notify: boolean;
  chatId: number;
  userId: number;
  name: string;
  username: string;
};
export async function codeLinkEffect(
  repo: LocalRepository,
  botId: string,
  session: Session,
  name: string,
  args: V[],
  now: number,
  zone?: string,
): Promise<V> {
  const userId =
    typeof session.eventVariables?.user_id === "number"
      ? session.eventVariables.user_id
      : session.chatId;
  const key = repo.sessionKey(botId, userId);
  if (name.startsWith("remove_")) {
    if (args.length)
      throw new CodeError("Удаление ссылок вызывается без аргументов");
    const filter =
      name === "remove_one_time_links"
        ? " AND one_shot=1"
        : name === "remove_timer_links"
          ? " AND expires_at IS NOT NULL"
          : "";
    await repo.db
      .prepare(
        "UPDATE code_links SET disabled=1 WHERE bot_id=? AND contact_key=?" +
          filter,
      )
      .run(botId, key);
    return null;
  }
  let url: URL;
  try {
    url = new URL(str(args[0]));
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw Error();
  } catch {
    throw new CodeError(
      "Ссылка должна иметь протокол http или https без логина/пароля",
    );
  }
  let expires: number | null = null,
    oneShot = Boolean(args[1]);
  if (name.endsWith("_timeout")) {
    const minutes = Number(args[1]);
    if (!Number.isFinite(minutes) || minutes <= 0)
      throw new CodeError("Срок ссылки должен быть положительным числом минут");
    expires = now + minutes * 60000;
    oneShot = Boolean(args[2]);
  }
  if (name.endsWith("_date")) {
    const functions = createCodeFunctions({
      now,
      zone:
        zone ??
        (typeof session.variables?.timezone === "string"
          ? session.variables.timezone
          : "UTC"),
    });
    const date =
      Number(
        functions.convert_datetime(
          str(args[1]) + " " + str(args[2]),
          "%d.%m.%Y %H:%M",
          "%s",
        ),
      ) * 1000;
    if (!Number.isFinite(date) || date <= now)
      throw new CodeError("Укажите будущую дату и время окончания ссылки");
    expires = date;
    oneShot = Boolean(args[3]);
  }
  const origin = process.env.APP_URL;
  if (!origin)
    throw new CodeError("Не настроен публичный адрес приложения APP_URL");
  const base = new URL(origin);
  if (!["http:", "https:"].includes(base.protocol))
    throw new CodeError("Неверный APP_URL");
  const token = randomBytes(24).toString("base64url"),
    id = repo.privateLookup(`code-link:${token}`);
  const data: LinkData = {
    url: url.href,
    notify: name.startsWith("proxy"),
    chatId: session.chatId,
    userId,
    name: session.firstName,
    username: session.username,
  };
  await repo.db
    .prepare(
      "INSERT INTO code_links(id,bot_id,contact_key,expires_at,one_shot,payload) VALUES(?,?,?,?,?,?)",
    )
    .run(
      id,
      botId,
      key,
      expires,
      oneShot ? 1 : 0,
      repo.encode(data, `link:${id}`),
    );
  return new URL(`/r/${token}`, base).href;
}
export async function openCodeLink(
  repo: LocalRepository,
  token: string,
  consume = true,
  now = Date.now(),
): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const id = repo.privateLookup(`code-link:${token}`);
  return repo.transaction(async () => {
    const row = await repo.db
      .prepare("SELECT * FROM code_links WHERE id=?")
      .get(id);
    if (
      !row ||
      row.disabled ||
      (row.expires_at != null && row.expires_at <= now) ||
      (row.one_shot && row.used_at != null)
    )
      return null;
    const data = repo.decode<LinkData>(row.payload, `link:${id}`);
    if (consume) {
      const claimed = await repo.db
        .prepare(
          "UPDATE code_links SET used_at=? WHERE id=? AND disabled=0 AND (one_shot=0 OR used_at IS NULL)",
        )
        .run(now, id);
      if (!claimed.changes) return null;
      if (data.notify) {
        const bot = await repo.bot(row.bot_id);
        if (bot?.enabled)
          await routeTelegramEvent(repo, bot, {
            update_id: randomBytes(6).readUIntBE(0, 6),
            link_was_pressed: {
              chat: { id: data.chatId, type: "private" },
              from: {
                id: data.userId,
                first_name: data.name,
                username: data.username,
              },
              text: `link_was_pressed ${data.url}`,
              url: data.url,
            },
          });
      }
    }
    return data.url;
  });
}
