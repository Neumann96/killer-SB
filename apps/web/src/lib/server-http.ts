import { TelegramError } from "@killer-sb/server/telegram";
import { isIP } from "node:net";
import { MediaError } from "@killer-sb/server/media";
import {
  CollaborationError,
  getCollaborationRepository,
} from "@killer-sb/server/collaboration";
export const sessionCookie = "flowbot_session";
export function cookieToken(request: Request) {
  const values =
    request.headers
      .get("cookie")
      ?.split(";")
      .map((part) => part.trim())
      .filter((part) => part.startsWith(`${sessionCookie}=`)) ?? [];
  if (values.length !== 1) return null;
  const token = values[0].slice(sessionCookie.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}
export function authClient(request: Request): string {
  // Production Next listens only on loopback; deploy/nginx.conf OVERWRITES
  // X-Forwarded-For with $remote_addr. Do not expose that upstream directly.
  if (process.env.NODE_ENV !== "production") return "local";
  const address = request.headers.get("x-forwarded-for")?.trim() ?? "";
  const version = isIP(address);
  try {
    return version === 6
      ? new URL(`http://[${address}]`).hostname
      : version === 4
        ? address
        : "unattributed";
  } catch {
    return "unattributed";
  }
}
export async function requireAccount(request: Request) {
  const user = await getCollaborationRepository().session(cookieToken(request));
  if (!user) throw new CollaborationError(401, "Войдите в аккаунт.");
  return user;
}
export function checkLocal(request: Request, mutation = false) {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  const configured = process.env.APP_URL ? new URL(process.env.APP_URL) : null;
  const origin = configured?.origin ?? `${url.protocol}//${host}`;
  if (
    !host ||
    (configured
      ? host !== configured.host
      : !["127.0.0.1", "localhost"].includes(url.hostname) ||
        !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))
  )
    throw new Error("LOCAL_ONLY");
  // Trust configured origin, never client-supplied forwarding headers.
  if (mutation && request.headers.get("origin") !== origin)
    throw new Error("ORIGIN");
}
export function secureCookies(request: Request) {
  return new URL(process.env.APP_URL ?? request.url).protocol === "https:";
}
export async function readBody(
  request: Request,
  maximum = 32 * 1024 * 1024,
  timeoutMs = 30000,
): Promise<unknown> {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get("content-type") ?? "",
    )
  )
    throw new Error("BODY");
  if (Number(request.headers.get("content-length")) > maximum)
    throw new CollaborationError(413, "Слишком большой запрос.");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("BODY");
  const parts: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new CollaborationError(408, "Истекло время загрузки запроса."));
      void reader.cancel().catch(() => {});
    }, timeoutMs);
  });
  try {
    while (true) {
      const part = await Promise.race([reader.read(), timeout]);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximum) {
        void reader.cancel().catch(() => {});
        throw new CollaborationError(413, "Слишком большой запрос.");
      }
      parts.push(part.value);
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } finally {
    clearTimeout(timer!);
  }
}
export function apiFailure(error: unknown) {
  if (error instanceof CollaborationError || error instanceof MediaError)
    return Response.json(
      { error: error.message },
      {
        status: error.status,
        headers: {
          "Cache-Control": "no-store",
          ...([429, 503].includes(error.status)
            ? { "Retry-After": error.status === 429 ? "300" : "3" }
            : {}),
        },
      },
    );
  if (error instanceof TelegramError)
    return Response.json(
      { error: error.message },
      {
        status: error.code === 401 ? 422 : 502,
        headers: { "Cache-Control": "no-store" },
      },
    );
  if (
    error instanceof Error &&
    ["LOCAL_ONLY", "ORIGIN"].includes(error.message)
  )
    return Response.json(
      { error: "Запрос недоступен с этого адреса." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  return Response.json(
    { error: "Не удалось выполнить запрос. Проверьте данные и повторите." },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}
