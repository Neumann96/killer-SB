import { TelegramError } from "@killer-sb/server/telegram";
import { MediaError } from "@killer-sb/server/media";
import {
  CollaborationError,
  getCollaborationRepository,
} from "@killer-sb/server/collaboration";
export const sessionCookie = "flowbot_session";
export function cookieToken(request: Request) {
  return (
    request.headers
      .get("cookie")
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${sessionCookie}=`))
      ?.slice(sessionCookie.length + 1) ?? null
  );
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
export async function readBody(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new Error("BODY");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("BODY");
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > 32 * 1024 * 1024) {
      await reader.cancel();
      throw new Error("BODY");
    }
    parts.push(part.value);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
export function apiFailure(error: unknown) {
  if (error instanceof CollaborationError || error instanceof MediaError)
    return Response.json(
      { error: error.message },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  if (error instanceof TelegramError)
    return Response.json(
      { error: error.message },
      { status: error.code === 401 ? 422 : 502 },
    );
  if (
    error instanceof Error &&
    ["LOCAL_ONLY", "ORIGIN"].includes(error.message)
  )
    return Response.json(
      { error: "Запрос недоступен с этого адреса." },
      { status: 403 },
    );
  return Response.json(
    { error: "Не удалось выполнить запрос. Проверьте данные и повторите." },
    { status: 400 },
  );
}
