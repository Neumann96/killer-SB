import type { CodeValue } from "@killer-sb/domain/code";
import { LocalRepository } from "./index";
export async function lastTelegramMessage(
  repo: LocalRepository,
  botId: string,
  chatId: number,
): Promise<number | null> {
  const key = repo.sessionKey(botId, chatId),
    aad = `last-message:${botId}:${key}`;
  const row = await repo.db
    .prepare(
      "SELECT payload FROM telegram_message_history WHERE bot_id=? AND chat_key=?",
    )
    .get(botId, key);
  return row ? repo.decode<{ id: number }>(row.payload, aad).id : null;
}
export async function rememberTelegramMessage(
  repo: LocalRepository,
  botId: string,
  chatId: number,
  value: CodeValue,
): Promise<number | null> {
  const result = (Array.isArray(value) ? value.at(-1) : value) as Record<
    string,
    CodeValue
  > | null;
  const id = result?.message_id;
  if (typeof id !== "number") return null;
  const key = repo.sessionKey(botId, chatId),
    aad = `last-message:${botId}:${key}`;
  await repo.db
    .prepare(
      "INSERT INTO telegram_message_history VALUES(?,?,?) ON CONFLICT(bot_id,chat_key) DO UPDATE SET payload=excluded.payload",
    )
    .run(botId, key, repo.encode({ id }, aad));
  return id;
}
