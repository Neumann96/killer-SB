import { flowSchema, validateFlow } from "@killer-sb/domain";
import { getRepository } from "@killer-sb/server";
import { TelegramClient } from "@killer-sb/server/telegram";
import { apiFailure, checkLocal, readBody } from "@/lib/server-http";
export const runtime = "nodejs";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    checkLocal(request, true);
    const { id } = await context.params;
    const repo = getRepository();
    if (!repo.bot(id))
      return Response.json({ error: "Бот не найден." }, { status: 404 });
    const body = (await readBody(request)) as {
      flow?: unknown;
      takeover?: unknown;
    };
    const flow = flowSchema.parse(body.flow);
    const issues = validateFlow(flow);
    if (issues.length)
      return Response.json({ error: issues[0].message }, { status: 422 });
    const api = new TelegramClient(repo.token(id));
    const webhook = await api.call<{ url: string }>("getWebhookInfo");
    if (webhook.url && body.takeover !== true)
      return Response.json(
        {
          error:
            "Бот подключён к другому сервису. Для запуска нужно переключить получение сообщений в flowbot.",
          requiresTakeover: true,
        },
        { status: 409 },
      );
    if (webhook.url)
      await api.call("deleteWebhook", { drop_pending_updates: false });
    const publication = repo.activate(id, flow);
    return Response.json({
      publication,
      bots: repo.listBots(),
      workerOnline: repo.workerOnline(),
    });
  } catch (error) {
    return apiFailure(error);
  }
}
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    checkLocal(request, true);
    const { id } = await context.params;
    const repo = getRepository();
    repo.pause(id);
    return Response.json({
      bots: repo.listBots(),
      workerOnline: repo.workerOnline(),
    });
  } catch (error) {
    return apiFailure(error);
  }
}
