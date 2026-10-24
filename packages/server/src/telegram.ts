import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";

export type TelegramUpload = {
  name: string;
  mimeType: string;
  size: number;
  body: AsyncIterable<Uint8Array>;
};
export class TelegramError extends Error {
  context?: { botId: string; privateDelivery: boolean };
  constructor(
    public code: number,
    message: string,
    public retryAfter = 0,
  ) {
    super(message);
  }
}
export type BotIdentity = {
  id: number;
  is_bot: boolean;
  first_name: string;
  username: string;
};
export type TelegramUpdate = {
  [key: string]: unknown;
  update_id: number;
  message?: {
    message_id: number;
    date: number;
    text?: string;
    chat: { id: number; type: string };
    from?: { id: number; first_name?: string; username?: string };
  };
  callback_query?: {
    id: string;
    data?: string;
    from: { id: number };
    message?: { chat: { id: number; type: string } };
  };
};
export class TelegramClient {
  constructor(
    private token: string,
    private transport: typeof fetch = fetch,
  ) {}
  async call<T>(
    method: string,
    params: Record<string, unknown> = {},
    timeout = 12000,
  ): Promise<T> {
    return this.request<T>(method, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeout),
    });
  }
  async upload<T>(
    method: string,
    params: Record<string, unknown>,
    field: string,
    file: TelegramUpload,
  ): Promise<T> {
    return this.uploadFiles<T>(method, params, { [field]: file });
  }
  async uploadFiles<T>(
    method: string,
    params: Record<string, unknown>,
    files: Record<string, TelegramUpload>,
  ): Promise<T> {
    const boundary = `flowbot-${randomUUID()}`;
    if (Object.keys(files).length > 10)
      throw new Error("Too many upload files");
    let fields = "";
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined || Object.hasOwn(files, name)) continue;
      if (!/^[a-z_][a-z_0-9]*$/.test(name))
        throw new Error("Invalid Telegram field");
      fields += `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${typeof value === "object" ? JSON.stringify(value) : String(value)}\r\n`;
    }
    const head = Buffer.from(fields);
    const parts = Object.entries(files).map(([field, file]) => {
      if (!/^[a-z_][a-z_0-9]*$/.test(field))
        throw new Error("Invalid upload field");
      const filename = file.name.replace(/["\\\r\n]/g, "_");
      return {
        file,
        header: Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${file.mimeType}\r\n\r\n`,
        ),
      };
    });
    const tail = Buffer.from(`--${boundary}--\r\n`);
    async function* body() {
      yield head;
      for (const part of parts) {
        yield part.header;
        yield* part.file.body;
        yield Buffer.from("\r\n");
      }
      yield tail;
    }
    const stream = Readable.from(body());
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      duplex: "half",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(
          head.length +
            parts.reduce(
              (sum, p) => sum + p.header.length + p.file.size + 2,
              0,
            ) +
            tail.length,
        ),
      },
      body: stream as unknown as BodyInit,
      signal: AbortSignal.timeout(90000),
    };
    try {
      return await this.request<T>(method, init);
    } finally {
      stream.destroy();
    }
  }
  private async request<T>(method: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await this.transport(
        `https://api.telegram.org/bot${this.token}/${method}`,
        init,
      );
    } catch {
      throw new TelegramError(
        0,
        "Telegram не ответил. Результат отправки может быть неизвестен.",
      );
    }
    let data: {
      ok?: boolean;
      result?: T;
      error_code?: number;
      parameters?: { retry_after?: number };
    };
    try {
      data = await response.json();
    } catch {
      throw new TelegramError(0, "Не удалось прочитать ответ Telegram.");
    }
    if (!data.ok) {
      const code = data.error_code ?? response.status;
      const message =
        code === 401
          ? "Токен недействителен или отозван."
          : code === 409
            ? "Бот уже получает сообщения в другом сервисе или процессе."
            : code === 429
              ? "Telegram временно ограничил частоту запросов."
              : code === 403
                ? "Получатель недоступен для бота."
                : "Telegram отклонил запрос. Проверьте содержимое и настройки.";
      throw new TelegramError(
        code,
        message,
        Math.max(0, Number(data.parameters?.retry_after) || 0),
      );
    }
    return data.result as T;
  }
}

export async function inspectToken(token: string, transport?: typeof fetch) {
  if (!/^\d{5,16}:[A-Za-z0-9_-]{30,128}$/.test(token))
    throw new TelegramError(401, "Проверьте формат токена из BotFather.");
  const api = new TelegramClient(token, transport);
  const user = await api.call<BotIdentity>("getMe");
  if (!user.is_bot || !Number.isSafeInteger(user.id) || !user.username)
    throw new TelegramError(401, "Токен не принадлежит Telegram-боту.");
  const webhook = await api.call<{ url: string }>("getWebhookInfo");
  return { user, hasWebhook: Boolean(webhook.url) };
}
