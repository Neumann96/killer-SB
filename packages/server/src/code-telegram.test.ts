import { describe, it, expect } from "vitest";
import { telegramFunctionDefinitions } from "@killer-sb/domain/telegram-functions";
import { telegramApiMethods } from "@killer-sb/domain/telegram-api-methods";
import { type CodeValue } from "@killer-sb/domain/code";
import {
  telegramCodeRequest,
  validateTelegramCodeRequest,
} from "./code-telegram";
const now = Date.parse("2026-10-23T12:00:00Z");
describe("documented Telegram function adapters", () => {
  it("maps every named adapter to a real method and valid parameter names", () => {
    const failures: string[] = [];
    for (const entry of telegramFunctionDefinitions) {
      const args = entry.args.map((name): CodeValue => {
        if (name === "permission" || name === "media_permissions")
          return [1, 1, 1, 1, 1, 1, 1, 1, 1];
        if (name === "promote_options_list") return ["can_manage_chat"];
        if (name === "commands") return [["start", "Start"]];
        if (name === "currency") return "RUB";
        if (name === "prices") return [["Item", 20.75]];
        if (name === "scope") return "default";
        if (name === "options") return ["One", "Two"];
        if (name === "reaction") return "🔥";
        if (name === "reply_markup") return { inline_keyboard: [] };
        if (name === "entities" || name === "message_ids") return [];
        if (name === "media") return { type: "photo", media: "file-id" };
        if (name === "media_list")
          return [
            { type: "photo", media: "file-a" },
            { type: "photo", media: "file-b" },
          ];
        if (name.endsWith("_list")) return [["file-a"], ["file-b"]];
        if (name === "parse_mode") return "html";
        if (name === "token" || name === "bot_name") return null;
        if (name === "language" || name === "language_code") return "ru";
        if (
          [
            "chat_id",
            "platform_id",
            "user_id",
            "message_id",
            "client_message_id",
            "reply_to_message_id",
            "message_thread_id",
            "from_chat_id",
            "sender_chat_id",
            "correct_option_id",
            "hours",
            "minutes",
            "member_limit",
            "icon_color",
            "latitude",
            "longitude",
            "cache_time",
          ].includes(name)
        )
          return 1;
        if (
          [
            "protect_content",
            "disable_notification",
            "has_spoiler",
            "is_anonymous",
            "allows_multiple_answers",
            "request",
            "show_alert",
            "show_caption_above_media",
            "disable_web_page_preview",
          ].includes(name)
        )
          return false;
        return "sample";
      });
      const request = telegramCodeRequest(entry.name, args, now)!;
      expect(telegramApiMethods, entry.name).toContain(request.method);
      try {
        validateTelegramCodeRequest(request);
      } catch (error) {
        failures.push(`${entry.name}: ${String(error)}`);
      }
    }
    expect(failures).toEqual([]);
  });
  it("translates replies, preview flags and formatting", () => {
    const r = telegramCodeRequest(
      "tg_send_message",
      [123, "Hi", 5, { inline_keyboard: [] }, "html", 1, true, 0],
      now,
    )!;
    expect(r.params).toMatchObject({
      chat_id: 123,
      text: "Hi",
      reply_parameters: { message_id: 5 },
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      protect_content: true,
      disable_notification: false,
    });
    expect(
      telegramCodeRequest(
        "tg_send_message",
        [
          123,
          "Choose",
          null,
          [
            { type: "inline", text: "A", line: 0, index_in_line: 0 },
            {
              type: "inline",
              text: "B",
              line: 0,
              index_in_line: 1,
              url: "https://example.org",
            },
          ],
        ],
        now,
      )?.params.reply_markup,
    ).toEqual({
      inline_keyboard: [
        [
          { text: "A", callback_data: "A" },
          { text: "B", url: "https://example.org" },
        ],
      ],
    });
  });
  it("translates quiz indexes, expiration durations and command scope", () => {
    expect(
      telegramCodeRequest(
        "tg_send_quiz_poll",
        [123, "Q", ["a", "b"], "why", 2],
        now,
      )?.params,
    ).toMatchObject({ correct_option_ids: [1], type: "quiz" });
    expect(
      telegramCodeRequest("tg_ban_chat_member", [-100, 123, 2], now)?.params
        .until_date,
    ).toBe(now / 1000 + 7200);
    expect(
      telegramCodeRequest(
        "tg_set_command",
        [[["start", "Go"]], "ru", "chat_member", 123, 456],
        now,
      )?.params,
    ).toMatchObject({
      commands: [{ command: "start", description: "Go" }],
      scope: { type: "chat_member", chat_id: 123, user_id: 456 },
    });
    expect(
      telegramCodeRequest(
        "tg_send_invoice",
        ["FAKE_PROVIDER", 123, "T", "D", "RUB", [["Item", 20.75]]],
        now,
      )?.params,
    ).toMatchObject({
      payload: "tg_payment",
      prices: [{ label: "Item", amount: 2075 }],
    });
    expect(() =>
      telegramCodeRequest(
        "tg_send_invoice",
        ["FAKE_PROVIDER", 123, "T", "D", "RUB", [["Item", 1.005]]],
        now,
      ),
    ).toThrow(/знаков/);
  });
  it("permits full API dictionaries while blocking transport takeover", () => {
    expect(
      telegramCodeRequest(
        "tg_send_invoice",
        [{ chat_id: 123, title: "Title" }],
        now,
      )?.method,
    ).toBe("sendInvoice");
    expect(() =>
      telegramCodeRequest(
        "tg_api",
        ["setWebhook", { url: "https://example.org" }],
        now,
      ),
    ).toThrow();
    expect(telegramCodeRequest("tg_set_webhook", [{}], now)).toBeNull();
    expect(() =>
      validateTelegramCodeRequest({
        method: "sendMessage",
        params: { chat_id: 123 },
      }),
    ).toThrow(/text/);
  });
});
