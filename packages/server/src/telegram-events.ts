import { randomUUID } from "node:crypto";
import { findStartBlock } from "@killer-sb/domain";
import { renderMessageText } from "@killer-sb/domain/telegram-text";
import { telegramCurrencyExponents } from "@killer-sb/domain/telegram-currencies";
import {
  checkCodeValue,
  type CodeVariables,
  type CodeValue,
} from "@killer-sb/domain/code";
import { LocalRepository, type BotRow, type Session } from "./index";
import type { TelegramUpdate } from "./telegram";

type Data = { [key: string]: any };
type EventReference = {
  chatId: number;
  userId: number;
  name: string;
  username: string;
  business_connection_id: CodeValue;
  message_thread_id: CodeValue;
};
export async function rememberPollContext(
  repo: LocalRepository,
  botId: string,
  response: CodeValue,
  session: Session,
): Promise<void> {
  const message = response as Data;
  if (!message?.poll?.id) return;
  const key = repo.privateLookup(`poll:${botId}:${message.poll.id}`);
  const chatId = Number(message.chat?.id ?? session.chatId);
  if (!Number.isSafeInteger(chatId)) return;
  const value: EventReference = {
    chatId,
    userId: Number(session.eventVariables?.user_id ?? session.chatId),
    name: session.firstName,
    username: session.username,
    business_connection_id:
      session.eventVariables?.business_connection_id ?? null,
    message_thread_id: session.eventVariables?.message_thread_id ?? null,
  };
  await repo.db
    .prepare("INSERT OR IGNORE INTO telegram_poll_context VALUES(?,?,?)")
    .run(botId, key, repo.encode(value, `poll:${botId}:${key}`));
}
export function telegramEventContext(
  update: TelegramUpdate,
  reference?: EventReference,
): {
  type: string;
  chatId: number;
  userId: number;
  name: string;
  username: string;
  vars: CodeVariables;
} | null {
  const raw = update as Data,
    type = Object.keys(raw).find(
      (k) => k !== "update_id" && raw[k] && typeof raw[k] === "object",
    );
  if (!type) return null;
  const event: Data = raw[type],
    message: Data = event.message ?? event;
  const actor: Data =
    event.from ??
    event.user ??
    message.from ??
    event.boost?.source?.user ??
    event.source?.user ??
    event.voter_chat ??
    (event.user_chat_id
      ? { id: event.user_chat_id }
      : reference
        ? {
            id: reference.userId,
            first_name: reference.name,
            username: reference.username,
          }
        : {});
  const chat: Data =
    message.chat ?? event.chat ?? (reference ? { id: reference.chatId } : {});
  const chatId = chat.id ?? actor.id,
    userId = actor.id ?? chatId;
  if (!Number.isSafeInteger(chatId) || !Number.isSafeInteger(userId))
    return null;
  const vars: CodeVariables = {
    event_type: type,
    user_id: userId,
    chat_id: chatId,
    question:
      message.text ?? message.caption ?? event.query ?? event.data ?? "",
    last_name: actor.last_name ?? "",
    language_code: actor.language_code ?? "",
    callback_query_id: type === "callback_query" ? event.id : null,
    inline_query_id: type === "inline_query" ? event.id : null,
    pre_checkout_query_id: type === "pre_checkout_query" ? event.id : null,
    shipping_query_id: type === "shipping_query" ? event.id : null,
    business_connection_id:
      event.business_connection_id ??
      (type === "business_connection"
        ? event.id
        : (reference?.business_connection_id ?? null)),
    message_id: message.message_id ?? null,
    reply_from: message.reply_to_message?.from?.id ?? null,
    message_thread_id:
      message.message_thread_id ?? reference?.message_thread_id ?? null,
    chat_member_id:
      event.new_chat_member?.user?.id ??
      event.old_chat_member?.user?.id ??
      message.new_chat_members?.[0]?.id ??
      actor.id ??
      null,
  };
  const payment = message.successful_payment;
  if (payment) {
    const amount =
      Number(payment.total_amount) /
      10 ** (telegramCurrencyExponents[payment.currency] ?? 2);
    Object.assign(vars, {
      payment_payload: payment.invoice_payload,
      payment_currency: payment.currency,
      payment_total_amount: payment.total_amount,
      payment_amount: amount,
      tg_payment_name: payment.order_info?.name ?? "",
      tg_payment_phone: payment.order_info?.phone_number ?? "",
      tg_payment_email: payment.order_info?.email ?? "",
      question: `${payment.invoice_payload} ${chatId} ${amount} ${payment.currency} ${payment.provider_payment_charge_id ?? payment.telegram_payment_charge_id}`,
    });
  }
  return {
    type,
    chatId,
    userId,
    name: actor.first_name ?? "",
    username: actor.username ?? "",
    vars,
  };
}
/** Explicit event entry points run separately, preserving an active personal funnel. */
export async function routeTelegramEvent(
  repo: LocalRepository,
  bot: BotRow,
  update: TelegramUpdate,
): Promise<boolean> {
  const pollId =
    (update.poll as Data | undefined)?.id ??
    (update.poll_answer as Data | undefined)?.poll_id;
  const pollKey = pollId
    ? repo.privateLookup(`poll:${bot.id}:${pollId}`)
    : null;
  const row = pollKey
    ? await repo.db
        .prepare(
          "SELECT payload FROM telegram_poll_context WHERE bot_id=? AND poll_key=?",
        )
        .get(bot.id, pollKey)
    : null;
  const reference = row
    ? repo.decode<EventReference>(row.payload, `poll:${bot.id}:${pollKey}`)
    : undefined;
  const context = telegramEventContext(update, reference);
  if (!context || !bot.active_flow) return false;
  const flow = (await repo.publication(bot.active_flow))?.flow;
  if (!flow) return false;
  const event = (update as Data)[context.type] as Data;
  const contentType = [
    "successful_payment",
    "photo",
    "video",
    "animation",
    "audio",
    "voice",
    "video_note",
    "document",
    "contact",
    "location",
    "venue",
    "new_chat_members",
    "left_chat_member",
    "web_app_data",
  ].find((type) => event[type]);
  const routeType = contentType ?? context.type;
  if (
    !context.type.includes("query") &&
    typeof event.date === "number" &&
    event.date * 1000 + 999 < bot.activated_at
  )
    return false;
  const trigger =
    context.type === "callback_query" && typeof event.data === "string"
      ? `callback:${event.data}`
      : contentType === "successful_payment"
        ? `payment:${event.successful_payment.invoice_payload}`
        : context.type === "link_was_pressed"
          ? event.text
          : null;
  const start =
    (trigger ? findStartBlock(flow.nodes, trigger) : undefined) ??
    findStartBlock(flow.nodes, `event:${routeType}`) ??
    findStartBlock(flow.nodes, `event:${context.type}`);
  if (!start) return false;
  const contact = await repo.session(repo.sessionKey(bot.id, context.userId));
  if (contact?.stopped) return false;
  const key = `event:${context.type}:${bot.id}:${update.update_id}`;
  const session: Session = {
    chatId: context.chatId,
    firstName: context.name || contact?.firstName || "",
    username: context.username || contact?.username || "",
    flowId: bot.active_flow,
    runId: randomUUID(),
    nodeId: start.id,
    step: 0,
    waiting: false,
    tags: contact?.tags ?? [],
    stopped: false,
    eventExecution: true,
    eventVariables: { ...context.vars, event_type: routeType },
    telegramUpdate: checkCodeValue(
      JSON.parse(JSON.stringify(update)) as CodeValue,
    ),
    variables: contact?.variables ?? {},
  };
  await repo.putSession(key, bot.id, session);
  await repo.queue(bot.id, key, session);
  return true;
}
export function inlineBotResults(
  value: CodeValue,
  query: string,
  variables: CodeVariables = {},
): CodeValue[] {
  const data = typeof value === "string" ? JSON.parse(value) : value;
  const menu =
    !Array.isArray(data) && data && typeof data === "object"
      ? Object.hasOwn(data, query)
        ? data[query]
        : []
      : data;
  if (!Array.isArray(menu)) return [];
  const list = menu
    .map((item, i) => {
      const record =
        item && typeof item === "object" && !Array.isArray(item)
          ? item
          : { title: item };
      const title = renderMessageText(
        String(record.title ?? ""),
        "plain",
        variables,
      );
      if (
        !title ||
        (Array.isArray(data) &&
          !title.toLowerCase().includes(query.toLowerCase()))
      )
        return null;
      return {
        type: "article",
        id: String(i),
        title: title.slice(0, 256),
        input_message_content: {
          message_text: renderMessageText(
            String(record.message_text ?? title),
            "plain",
            variables,
          ).slice(0, 4096),
        },
        ...(record.description
          ? {
              description: renderMessageText(
                String(record.description),
                "plain",
                variables,
              ),
            }
          : {}),
        ...(record.thumb_url
          ? { thumbnail_url: String(record.thumb_url) }
          : {}),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null)
    .slice(0, 50);
  return list;
}
