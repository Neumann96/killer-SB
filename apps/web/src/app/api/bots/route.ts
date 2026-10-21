import { getRepository } from "@killer-sb/server";
import { inspectToken } from "@killer-sb/server/telegram";
import { apiFailure, checkLocal, readBody } from "@/lib/server-http";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    checkLocal(request);
    const repo = getRepository();
    return Response.json(
      { bots: repo.listBots(), workerOnline: repo.workerOnline() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiFailure(error);
  }
}
export async function POST(request: Request) {
  try {
    checkLocal(request, true);
    const body = (await readBody(request)) as { token?: unknown };
    if (typeof body.token !== "string" || body.token.length > 200)
      throw new Error("TOKEN");
    const token = body.token.trim();
    const { user, hasWebhook } = await inspectToken(token);
    const repo = getRepository();
    repo.saveBot(String(user.id), user.first_name, user.username, token);
    return Response.json({
      bots: repo.listBots(),
      hasWebhook,
      workerOnline: repo.workerOnline(),
    });
  } catch (error) {
    return apiFailure(error);
  }
}
