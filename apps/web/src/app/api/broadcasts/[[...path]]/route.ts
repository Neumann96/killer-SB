import { getBroadcastRepository } from "@killer-sb/server/broadcasts";
import { CollaborationError } from "@killer-sb/server/collaboration";
import {
  apiFailure,
  checkLocal,
  readBody,
  requireAccount,
} from "@/lib/server-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path?: string[] }> };
async function dispatch(request: Request, context: Context) {
  try {
    checkLocal(request, request.method !== "GET");
    const user = await requireAccount(request);
    const url = new URL(request.url),
      projectId = url.searchParams.get("projectId") ?? "";
    const path = (await context.params).path ?? [],
      [id, action] = path;
    if (path.length > 2) throw new CollaborationError(404, "Не найдено.");
    const repo = getBroadcastRepository();
    let result: unknown;
    if (request.method === "GET") {
      if (action) throw new CollaborationError(404, "Не найдено.");
      result = id
        ? { broadcast: await repo.get(user.id, projectId, id) }
        : await repo.list(user.id, projectId, {
            state: url.searchParams.get("state") ?? undefined,
            query: url.searchParams.get("q") ?? undefined,
            cursor: url.searchParams.get("cursor") ?? undefined,
          });
    } else {
      const body = (await readBody(request)) as Record<string, unknown>;
      if (id === "from-block" && !action && request.method === "POST")
        result = {
          broadcast: await repo.createFromBlock(user.id, projectId, body),
        };
      else if (!id && request.method === "POST")
        result = { broadcast: await repo.create(user.id, projectId, body) };
      else if (id && !action && request.method === "PATCH") {
        const { revision, ...input } = body;
        result = {
          broadcast: await repo.update(user.id, projectId, id, revision, input),
        };
      } else if (id && action === "start" && request.method === "POST")
        result = {
          broadcast: await repo.start(user.id, projectId, id, body.revision),
        };
      else if (id && action === "stop" && request.method === "POST")
        result = {
          broadcast: await repo.stop(user.id, projectId, id, body.revision),
        };
      else if (id && !action && request.method === "DELETE") {
        await repo.remove(user.id, projectId, id, body.revision);
        result = { ok: true };
      } else throw new CollaborationError(404, "Не найдено.");
    }
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiFailure(error);
  }
}
export const GET = dispatch;
export const POST = dispatch;
export const PATCH = dispatch;
export const DELETE = dispatch;
