import { validateFlow } from "@killer-sb/domain";
import {
  CollaborationError,
  getCollaborationRepository,
} from "@killer-sb/server/collaboration";
import { getRepository } from "@killer-sb/server";
import { TelegramClient } from "@killer-sb/server/telegram";
import {
  apiFailure,
  checkLocal,
  readBody,
  requireAccount,
} from "@/lib/server-http";
export const runtime = "nodejs";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    checkLocal(request, true);
    const account = requireAccount(request),
      collaboration = getCollaborationRepository();
    const { id } = await context.params;
    const repo = getRepository();
    const bot = repo.bot(id);
    if (!bot?.project_id)
      return Response.json({ error: "Бот не найден." }, { status: 404 });
    const body = (await readBody(request)) as {
      documentId?: string;
      takeover?: unknown;
    };
    collaboration.permission(account.id, bot.project_id, "publish");
    const flow = collaboration.snapshot(
      account.id,
      bot.project_id,
      body.documentId ?? "",
    ).flow;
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
    collaboration.permission(account.id, bot.project_id, "publish");
    if (webhook.url)
      await api.call("deleteWebhook", { drop_pending_updates: false });
    const publication = repo.transaction(() => {
      collaboration.permission(account.id, bot.project_id!, "publish");
      const saved = repo.activate(id, flow);
      collaboration.savePublication(
        account.id,
        bot.project_id!,
        flow.id,
        saved,
      );
      return saved;
    });
    return Response.json({
      publication,
      bots: repo.listBots(bot.project_id),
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
    const account = requireAccount(request);
    const { id } = await context.params;
    const repo = getRepository();
    const bot = repo.bot(id);
    if (!bot?.project_id) throw new CollaborationError(404, "Бот не найден.");
    getCollaborationRepository().permission(account.id, bot.project_id, "bots");
    repo.pause(id);
    return Response.json({
      bots: repo.listBots(bot.project_id),
      workerOnline: repo.workerOnline(),
    });
  } catch (error) {
    return apiFailure(error);
  }
}
