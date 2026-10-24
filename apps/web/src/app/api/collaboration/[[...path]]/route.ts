import {
  CollaborationError,
  getCollaborationRepository,
  observeDocument,
} from "@killer-sb/server/collaboration";
import {
  apiFailure,
  checkLocal,
  cookieToken,
  readBody,
  requireAccount,
  sessionCookie,
  secureCookies,
  authClient,
} from "../../../../lib/server-http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = {
  params: Promise<{
    path?: string[];
  }>;
};
const json = (data: unknown, headers: Record<string, string> = {}) =>
  Response.json(data, { headers: { "Cache-Control": "no-store", ...headers } });
function sessionHeader(token: string, request: Request) {
  return `${sessionCookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? 604800 : 0}${secureCookies(request) ? "; Secure" : ""}`;
}
async function dispatch(request: Request, context: Context) {
  try {
    const mutate = request.method === "POST";
    checkLocal(request, mutate);
    const paths = (await context.params).path ?? [],
      [root, id, section, documentId, action, subaction] = paths;
    const repo = getCollaborationRepository();
    if (root === "auth") {
      if ((mutate && paths.length !== 2) || (!mutate && paths.length !== 1))
        throw new CollaborationError(404, "Не найдено.");
      if (!mutate) {
        const user = await repo.session(cookieToken(request));
        return json({
          user,
          configured: await repo.configured(),
          projects: user ? await repo.projects(user.id) : [],
        });
      }
      if (id === "logout") {
        await repo.logout(cookieToken(request));
        return json({ ok: true }, { "Set-Cookie": sessionHeader("", request) });
      }
      if (id === "login" || id === "register") {
        if (process.env.NODE_ENV === "production" && !secureCookies(request))
          throw new CollaborationError(503, "Для входа требуется HTTPS.");
        if (new URL(request.url).search)
          throw new CollaborationError(
            400,
            "Данные входа передаются только в теле запроса.",
          );
        const result = await repo[id](
          await readBody(request, 8192, 5000),
          authClient(request),
          cookieToken(request),
        );
        return json(
          { user: result.user, projects: result.projects },
          { "Set-Cookie": sessionHeader(result.token, request) },
        );
      }
      throw new CollaborationError(404, "Не найдено.");
    }
    const user = await requireAccount(request);
    if (root !== "projects") throw new CollaborationError(404, "Не найдено.");
    if (!id)
      return json(
        mutate
          ? {
              project: await repo.createProject(
                user.id,
                (
                  (await readBody(request)) as {
                    title?: unknown;
                  }
                ).title,
              ),
            }
          : { projects: await repo.projects(user.id) },
      );
    if (!section && !mutate)
      return json({
        project: await repo.permission(user.id, id),
        documents: await repo.documents(user.id, id),
      });
    if (section === "members")
      return json({
        members: mutate
          ? await repo.changeMember(user.id, id, await readBody(request))
          : await repo.members(user.id, id),
      });
    if (section === "export" && !mutate)
      return json(await repo.exportProject(user.id, id));
    if (section === "import" && mutate)
      return json(
        await repo.importLegacy(user.id, id, await readBody(request)),
      );
    if (section === "documents") {
      if (!documentId && mutate)
        return json({
          document: await repo.createDocument(
            user.id,
            id,
            (
              (await readBody(request)) as {
                title?: unknown;
              }
            ).title,
          ),
        });
      if (documentId && action === "events" && !mutate) {
        await repo.permission(user.id, id);
        let revision = Math.max(
          0,
          Number(new URL(request.url).searchParams.get("since")) || 0,
        );
        const encoder = new TextEncoder();
        let finish = () => {};
        const stream = new ReadableStream({
          start(controller) {
            let stopped = false,
              polling = false,
              lastLeases = "",
              lastDocuments = "",
              ticks = 0;
            const send = (type: string, value: unknown) => {
              if (!stopped)
                controller.enqueue(
                  encoder.encode(
                    `event: ${type}\ndata: ${JSON.stringify(value)}\n\n`,
                  ),
                );
            };
            const stop = () => {
              if (stopped) return;
              stopped = true;
              clearInterval(timer);
              unsubscribe();
              request.signal.removeEventListener("abort", stop);
              try {
                controller.close();
              } catch {}
            };
            const poll = async () => {
              if (stopped || polling) return;
              polling = true;
              try {
                const current = await repo.session(cookieToken(request));
                if (!current)
                  throw new CollaborationError(401, "Войдите в аккаунт.");
                const project = await repo.permission(user.id, id);
                for (const event of await repo.events(
                  user.id,
                  id,
                  documentId,
                  revision,
                )) {
                  send("change", {
                    ...event,
                    history: await repo.history(user.id, id, documentId),
                  });
                  revision = event.revision;
                }
                const leases = await repo.leases(id, documentId),
                  serialized = JSON.stringify(
                    leases.map(({ expiresAt: _, ...lease }) => lease),
                  );
                if (serialized !== lastLeases) {
                  lastLeases = serialized;
                  send("leases", leases);
                }
                const documents = await repo.documents(user.id, id),
                  documentList = JSON.stringify(documents);
                if (documentList !== lastDocuments) {
                  lastDocuments = documentList;
                  send("documents", documents);
                }
                if (++ticks % 10 === 0)
                  send("access", { permissions: project.permissions });
                if (!stopped && ticks % 20 === 0)
                  controller.enqueue(encoder.encode(": heartbeat\n\n"));
              } catch (error) {
                send("failure", {
                  error:
                    error instanceof Error
                      ? error.message
                      : "Соединение прервано.",
                });
                stop();
              } finally {
                polling = false;
              }
            };
            const unsubscribe = observeDocument(id, documentId, poll),
              timer = setInterval(poll, 1000);
            finish = stop;
            request.signal.addEventListener("abort", stop, { once: true });
            if (request.signal.aborted) stop();
            else void poll();
          },
          cancel() {
            finish();
          },
        });
        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
          },
        });
      }
      if (documentId && mutate) {
        await repo.permission(user.id, id);
        const body = (await readBody(request)) as Record<string, unknown>;
        if (action === "sync")
          return json(
            await repo.snapshot(
              user.id,
              id,
              documentId,
              Array.isArray(body.pendingIds)
                ? body.pendingIds.filter(
                    (v): v is string => typeof v === "string",
                  )
                : [],
            ),
          );
        if (action === "commands")
          return json(await repo.command(user.id, id, documentId, body));
        if (action === "leases") {
          const { blockId, editorId, token } = body;
          if (typeof blockId !== "string" || typeof editorId !== "string")
            throw new CollaborationError(422, "Некорректные данные.");
          if (subaction === "acquire")
            return json(
              await repo.acquire(user.id, id, documentId, blockId, editorId),
            );
          if (typeof token !== "string")
            throw new CollaborationError(422, "Некорректные данные.");
          if (subaction === "renew") {
            await repo.renew(user.id, id, documentId, blockId, editorId, token);
            return json({ ok: true });
          }
          if (subaction === "release") {
            await repo.release(
              user.id,
              id,
              documentId,
              blockId,
              editorId,
              token,
            );
            return json({ ok: true });
          }
        }
      }
    }
    throw new CollaborationError(404, "Не найдено.");
  } catch (error) {
    return apiFailure(error);
  }
}
export const GET = dispatch;
export const POST = dispatch;
