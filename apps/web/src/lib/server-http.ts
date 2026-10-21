import { TelegramError } from "@killer-sb/server/telegram";

export function checkLocal(request: Request, mutation = false) {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (
    !host ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
  )
    throw new Error("LOCAL_ONLY");
  // Next may normalize request.url to localhost; the validated Host is the browser-facing origin.
  if (mutation && request.headers.get("origin") !== `${url.protocol}//${host}`)
    throw new Error("ORIGIN");
}
export async function readBody(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new Error("BODY");
  const text = await request.text();
  if (text.length > 2 * 1024 * 1024) throw new Error("BODY");
  return JSON.parse(text);
}
export function apiFailure(error: unknown) {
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
