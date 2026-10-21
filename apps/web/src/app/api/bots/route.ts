import { getRepository } from "@killer-sb/server";
import {
  CollaborationError,
  getCollaborationRepository,
} from "@killer-sb/server/collaboration";
import { inspectToken } from "@killer-sb/server/telegram";
import {
  apiFailure,
  checkLocal,
  readBody,
  requireAccount,
} from "@/lib/server-http";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    checkLocal(request);
    const user = requireAccount(request),
      projectId = new URL(request.url).searchParams.get("projectId") ?? "";
    getCollaborationRepository().permission(user.id, projectId);
    const repo = getRepository();
    return Response.json(
      { bots: repo.listBots(projectId), workerOnline: repo.workerOnline() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiFailure(error);
  }
}
export async function POST(request: Request) {
  try {
    checkLocal(request, true);
    const account = requireAccount(request);
    const body = (await readBody(request)) as {
      token?: unknown;
      projectId?: string;
    };
    const projectId = body.projectId ?? "";
    getCollaborationRepository().permission(account.id, projectId, "bots");
    if (typeof body.token !== "string" || body.token.length > 200)
      throw new Error("TOKEN");
    const token = body.token.trim();
    const { user, hasWebhook } = await inspectToken(token);
    const repo = getRepository();
    repo.transaction(() => {
      getCollaborationRepository().permission(account.id, projectId, "bots");
      const existing = repo.bot(String(user.id));
      if (existing && existing.project_id !== projectId)
        throw new CollaborationError(
          409,
          "Бот уже принадлежит другому проекту.",
        );
      repo.saveBot(
        String(user.id),
        user.first_name,
        user.username,
        token,
        projectId,
      );
    });
    return Response.json({
      bots: repo.listBots(projectId),
      hasWebhook,
      workerOnline: repo.workerOnline(),
    });
  } catch (error) {
    return apiFailure(error);
  }
}
