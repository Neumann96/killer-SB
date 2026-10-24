import { telegramFunctionDefinitions } from "@killer-sb/domain/telegram-functions";
import { telegramApiMethods } from "@killer-sb/domain/telegram-api-methods";
import { telegramApiParameters } from "@killer-sb/domain/telegram-api-parameters";
import { telegramCurrencyExponents } from "@killer-sb/domain/telegram-currencies";
import {
  CodeError,
  checkCodeValue,
  codeString as str,
  type CodeValue as V,
} from "@killer-sb/domain/code";

const definitions = new Map<
  string,
  (typeof telegramFunctionDefinitions)[number]
>(telegramFunctionDefinitions.map((x) => [x.name, x]));
const apiMethods = new Set<string>(telegramApiMethods);
const objectMethods = new Map<string, string>(
  telegramApiMethods.map((method) => [
    "tg_" + method.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()),
    method,
  ]),
);
const boolean = (v: V) =>
  ![null, false, 0, "", "0", "False", "false"].includes(v as never);
function parse(v: V): V {
  if (typeof v !== "string") return v;
  try {
    return checkCodeValue(JSON.parse(v));
  } catch {
    throw new CodeError("Ожидается JSON для параметров Telegram");
  }
}
function list(v: V): V[] {
  const value = parse(v);
  if (!Array.isArray(value)) throw new CodeError("Ожидается массив Telegram");
  return value;
}
const booleanKeys = new Set([
  "protect_content",
  "disable_notification",
  "has_spoiler",
  "is_anonymous",
  "allows_multiple_answers",
  "show_alert",
  "show_caption_above_media",
  "need_name",
  "need_phone_number",
  "need_email",
]);
const jsonKeys = new Set([
  "reply_markup",
  "entities",
  "media",
  "message_ids",
  "reaction",
]);
const aliases: Record<string, string> = {
  platform_id: "chat_id",
  client_message_id: "reply_to_message_id",
  phone: "phone_number",
  sticker_id: "sticker",
  bot_action: "action",
  language: "language_code",
  topic_name: "name",
  icon: "icon_custom_emoji_id",
  title: "custom_title",
};
function legacyKeyboard(value: V): V {
  if (!Array.isArray(value)) return value;
  if (!value.length) return { remove_keyboard: true };
  const rows = new Map<
    number,
    { index: number; button: Record<string, V> }[]
  >();
  let kind = "";
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      throw new CodeError("Кнопки: ожидается массив словарей");
    const type = entry.type === "inline" ? "inline" : "reply";
    if (kind && kind !== type)
      throw new CodeError(
        "Telegram не поддерживает inline и reply в одном сообщении",
      );
    kind = type;
    const button: Record<string, V> = { text: str(entry.text) },
      line = Number(entry.line ?? 0),
      index = Number(entry.index_in_line ?? 0);
    if (
      !Number.isInteger(line) ||
      line < 0 ||
      line > 99 ||
      !Number.isInteger(index) ||
      index < 0 ||
      index > 7
    )
      throw new CodeError("Позиция кнопки вне допустимых границ");
    if (type === "inline") {
      if (entry.url) button.url = entry.url;
      else if (entry.inline_query != null)
        button.switch_inline_query = entry.inline_query;
      else if (entry.web_app)
        button.web_app =
          typeof entry.web_app === "string"
            ? { url: entry.web_app }
            : entry.web_app;
      else if (entry.login_url) button.login_url = entry.login_url;
      else if (entry.pay) button.pay = true;
      else {
        const data = str(entry.callback_data ?? entry.callback ?? entry.text);
        if (new TextEncoder().encode(data).length > 64)
          throw new CodeError("callback_data кнопки не больше 64 байт");
        button.callback_data = data;
      }
    } else
      for (const field of [
        "request_contact",
        "request_location",
        "request_poll",
        "request_users",
        "request_chat",
        "web_app",
      ])
        if (entry[field] != null) button[field] = entry[field];
    const row = rows.get(line) ?? [];
    row.push({ index, button });
    rows.set(line, row);
  }
  const keyboard = [...rows]
    .sort(([a], [b]) => a - b)
    .map(([, row]) =>
      row.sort((a, b) => a.index - b.index).map((x) => x.button),
    );
  return kind === "inline"
    ? { inline_keyboard: keyboard }
    : { keyboard, resize_keyboard: true };
}
export type TelegramCodeRequest = {
  method: string;
  params: Record<string, V>;
  bot?: string;
  result?: (value: V) => V;
};
export function validateTelegramCodeRequest(
  request: TelegramCodeRequest,
): void {
  const schema = telegramApiParameters[request.method];
  if (!schema)
    throw new CodeError(
      "Метод отсутствует в поддерживаемой версии Telegram API",
    );
  for (const name of schema.required)
    if (request.params[name] == null)
      throw new CodeError(`${request.method}: требуется параметр ${name}`);
  for (const name of Object.keys(request.params))
    if (!schema.fields.includes(name))
      throw new CodeError(
        `${request.method}: Telegram не поддерживает параметр ${name}`,
      );
}
/** Translate documented positional arguments, never arbitrary URLs or credentials. */
export function telegramCodeRequest(
  name: string,
  args: V[],
  now: number,
): TelegramCodeRequest | null {
  const definition = definitions.get(name);
  if (
    definition &&
    args.length === 1 &&
    args[0] &&
    typeof args[0] === "object" &&
    !Array.isArray(args[0])
  )
    return { method: definition.method, params: args[0] };
  if (!definition) {
    const method = name === "tg_api" ? str(args[0]) : objectMethods.get(name);
    if (!method) return null;
    if (!apiMethods.has(method) || args.length !== (name === "tg_api" ? 2 : 1))
      throw new CodeError(
        "Ожидается разрешённый метод Telegram и словарь параметров",
      );
    const params = parse(args[name === "tg_api" ? 1 : 0]);
    if (!params || typeof params !== "object" || Array.isArray(params))
      throw new CodeError("Параметры Telegram должны быть словарём");
    return { method, params };
  }
  if (args.length > definition.args.length)
    throw new CodeError(`${name}: слишком много аргументов`);
  let required = name.includes("description")
    ? name.startsWith("tg_get")
      ? 0
      : 1
    : name === "tg_get_forum_icon"
      ? 0
      : name === "tg_set_command"
        ? 1
        : name === "tg_get_command" || name === "tg_delete_command"
          ? 0
          : definition.args.length === 1
            ? 1
            : 2;
  const minimum: Record<string, number> = {
    tg_edit_message_text: 3,
    tg_set_reaction: 3,
    tg_edit_message_caption: 3,
    tg_edit_message_media: 3,
    tg_edit_message_reply_markup: 3,
    tg_copy_message: 3,
    tg_forward_message: 3,
    tg_send_venue: 5,
    tg_send_contact: 3,
    tg_promote_user: 3,
    tg_set_administrator_title: 3,
    tg_chat_permission: 2,
    tg_restrict_chat_member: 4,
    tg_send_poll: 3,
    tg_send_quiz_poll: 5,
    tg_close_general_forum_topic: 1,
    tg_reopen_general_forum_topic: 1,
    tg_hide_general_forum_topic: 1,
    tg_unhide_general_forum_topic: 1,
    tg_send_invoice: 6,
  };
  required = minimum[name] ?? required;
  if (args.length < required)
    throw new CodeError(`${name}: требуется не менее ${required} аргументов`);
  const raw: Record<string, V> = Object.fromEntries(
    definition.args.map((key, i) => [key, args[i] ?? null]),
  );
  const params: Record<string, V> = {};
  let bot: string | undefined;
  for (const [key, v] of Object.entries(raw)) {
    if (v == null || v === "") continue;
    if (key === "token" || key === "bot_name") {
      bot = str(v);
      continue;
    }
    if (
      [
        "scope",
        "commands",
        "hours",
        "minutes",
        "request",
        "permission",
        "media_permissions",
        "promote_options_list",
      ].includes(key) ||
      key.endsWith("_list")
    )
      continue;
    let target = aliases[key] ?? key;
    if (key === "title" && name !== "tg_set_administrator_title")
      target = "title";
    params[target] = booleanKeys.has(key)
      ? boolean(v)
      : key === "reaction" && typeof v === "string" && !v.startsWith("[")
        ? v
        : jsonKeys.has(key)
          ? parse(v)
          : v;
  }
  if (params.reply_markup)
    params.reply_markup = legacyKeyboard(params.reply_markup);
  if (params.parse_mode) {
    const modes: Record<string, string> = {
      html: "HTML",
      markdown: "Markdown",
      markdownv2: "MarkdownV2",
    };
    params.parse_mode =
      modes[str(params.parse_mode).toLowerCase()] ?? params.parse_mode;
  }
  if (name === "tg_set_bot_short_description") {
    params.short_description = raw.description ?? "";
    delete params.description;
  }
  if (name === "tg_send_invoice") {
    const currency = str(raw.currency).toUpperCase(),
      exp = telegramCurrencyExponents[currency];
    if (exp == null)
      throw new CodeError("Telegram не поддерживает указанную валюту");
    const amount = (value: V): number => {
      const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(str(value));
      if (!m) throw new CodeError("Стоимость должна быть числом");
      const fraction = m[3] ?? "";
      if (fraction.slice(exp).replace(/0/g, ""))
        throw new CodeError(
          `Валюта ${currency}: не более ${exp} знаков после точки`,
        );
      const units =
        BigInt(m[2]) * 10n ** BigInt(exp) +
        BigInt(fraction.slice(0, exp).padEnd(exp, "0") || "0");
      const result = Number(m[1] ? -units : units);
      if (!Number.isSafeInteger(result))
        throw new CodeError("Сумма слишком велика");
      return result;
    };
    params.currency = currency;
    params.payload = raw.payload || "tg_payment";
    params.prices = list(raw.prices).map((price) =>
      Array.isArray(price)
        ? { label: str(price[0]), amount: amount(price[1]) }
        : price,
    );
    if (currency === "XTR" && (params.prices as V[]).length !== 1)
      throw new CodeError("Для Stars нужна одна строка цены");
    if (params.provider_data && typeof params.provider_data === "object")
      params.provider_data = JSON.stringify(params.provider_data);
  }
  if (params.reply_to_message_id) {
    params.reply_parameters = {
      message_id: Number(params.reply_to_message_id),
    };
    delete params.reply_to_message_id;
  }
  if (params.disable_web_page_preview != null) {
    params.link_preview_options = {
      is_disabled: boolean(params.disable_web_page_preview),
    };
    delete params.disable_web_page_preview;
  }
  if (
    params.entities &&
    (name.includes("caption") ||
      (name.startsWith("tg_send_") &&
        !["tg_send_message", "tg_send_message_1"].includes(name)) ||
      name === "tg_copy_message")
  ) {
    params.caption_entities = params.entities;
    delete params.entities;
  }
  let method: string = definition.method;
  if (name === "tg_export_chat_link") method = "exportChatInviteLink";
  if (name.endsWith("_command")) {
    const type = str(raw.scope) || "default",
      scope: Record<string, V> = { type };
    if (type.startsWith("chat")) scope.chat_id = raw.platform_id;
    if (type === "chat_member") scope.user_id = raw.user_id;
    params.scope = scope;
    delete params.chat_id;
    delete params.user_id;
    if (raw.commands != null)
      params.commands = list(raw.commands).map((v) => {
        if (Array.isArray(v))
          return { command: str(v[0]), description: str(v[1]) };
        return v;
      });
  }
  if (name === "tg_create_chat_invite_link") {
    if (raw.hours)
      params.expire_date = Math.floor(now / 1000 + Number(raw.hours) * 3600);
    if (raw.request != null) params.creates_join_request = boolean(raw.request);
    if (params.creates_join_request) delete params.member_limit;
  }
  if (name === "tg_ban_chat_member" && raw.hours)
    params.until_date = Math.floor(now / 1000 + Number(raw.hours) * 3600);
  if (name === "tg_restrict_chat_member" && raw.minutes)
    params.until_date = Math.floor(now / 1000 + Number(raw.minutes) * 60);
  if (name === "tg_promote_user") {
    const selected = list(raw.promote_options_list);
    for (const key of selected) params[str(key)] = true;
  }
  if (name === "tg_chat_permission" || name === "tg_restrict_chat_member") {
    const p = list(raw.permission),
      media =
        raw.media_permissions == null ? null : list(raw.media_permissions);
    const keys = [
      "can_send_messages",
      "can_send_media_messages",
      "can_send_polls",
      "can_send_other_messages",
      "can_add_web_page_previews",
      "can_change_info",
      "can_invite_users",
      "can_pin_messages",
      "can_manage_topics",
    ];
    const permissions: Record<string, V> = {};
    keys.forEach((key, i) => {
      if (i !== 1) permissions[key] = boolean(p[i] ?? false);
    });
    [
      "can_send_audios",
      "can_send_documents",
      "can_send_photos",
      "can_send_videos",
      "can_send_video_notes",
      "can_send_voice_notes",
    ].forEach(
      (key, i) => (permissions[key] = boolean(media?.[i] ?? p[1] ?? false)),
    );
    params.permissions = permissions;
    params.use_independent_chat_permissions = true;
  }
  if (name === "tg_set_reaction") {
    if (typeof raw.reaction === "string" && !raw.reaction.startsWith("["))
      params.reaction = [{ type: "emoji", emoji: raw.reaction }];
  }
  if (name === "tg_send_poll" || name === "tg_send_quiz_poll") {
    params.options = list(raw.options).map((x) =>
      typeof x === "string" ? { text: x } : x,
    );
    params.type = name === "tg_send_quiz_poll" ? "quiz" : "regular";
    if (name === "tg_send_quiz_poll") {
      params.correct_option_ids = [Number(raw.correct_option_id) - 1];
      delete params.correct_option_id;
    }
    if (name === "tg_send_quiz_poll" && params.parse_mode) {
      params.explanation_parse_mode = params.parse_mode;
      delete params.parse_mode;
    }
  }
  if (name.startsWith("tg_send_some_")) {
    const type: Record<string, string> = {
        document: "document",
        audio: "audio",
        video: "video",
        photo: "photo",
      },
      kind = type[name.slice("tg_send_some_".length)];
    const input = raw[Object.keys(raw).find((k) => k.endsWith("_list"))!];
    params.media = list(input).map((item) => {
      if (!Array.isArray(item))
        throw new CodeError(
          "Медиагруппа: ожидается массив [file, caption, parse_mode]",
        );
      const media: Record<string, V> = { type: kind, media: item[0] };
      if (item[1]) media.caption = item[1];
      if (item[2])
        media.parse_mode =
          str(item[2]).toUpperCase() === "HTML" ? "HTML" : item[2];
      if (params.has_spoiler) media.has_spoiler = true;
      return media;
    });
    delete params.has_spoiler;
  } else if (name === "tg_send_media_group")
    params.media = parse(raw.media_list);
  if (name === "tg_get_forum_icon")
    return {
      method,
      params,
      bot,
      result: (value) =>
        Object.fromEntries(
          list(value)
            .filter((v) => v && typeof v === "object" && !Array.isArray(v))
            .map((v) => {
              const sticker = v as Record<string, V>;
              return [str(sticker.emoji), sticker.custom_emoji_id ?? null];
            }),
        ),
    };
  return { method, params, bot };
}
