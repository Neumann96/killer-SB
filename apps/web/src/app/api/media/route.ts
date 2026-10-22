import { Readable } from "node:stream";
import { mediaKinds, type MediaKind } from "@killer-sb/domain";
import { getMediaStore, MediaError } from "@killer-sb/server/media";
import { getCollaborationRepository } from "@killer-sb/server/collaboration";
import { apiFailure, checkLocal, requireAccount } from "@/lib/server-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  let source: Readable | undefined;
  try {
    checkLocal(request, true);
    const user = await requireAccount(request),
      params = new URL(request.url).searchParams;
    const projectId = params.get("projectId") ?? "",
      documentId = params.get("documentId") ?? "",
      blockId = params.get("blockId") ?? "";
    const editorId = request.headers.get("x-editor-id") ?? "",
      token = request.headers.get("x-lease-token") ?? "";
    const kind = params.get("kind") as MediaKind;
    if (!mediaKinds.includes(kind) || !request.body)
      throw new MediaError(422, "Выберите тип вложения и файл.");
    const length = request.headers.get("content-length");
    if (!length || !/^\d+$/.test(length))
      throw new MediaError(411, "Не удалось определить размер файла.");
    const size = Number(length),
      collaboration = getCollaborationRepository();
    const authorize = async () => {
      await collaboration.renew(
        user.id,
        projectId,
        documentId,
        blockId,
        editorId,
        token,
      );
    };
    await authorize();
    const snapshot = await collaboration.snapshot(
      user.id,
      projectId,
      documentId,
    );
    if (
      !snapshot.flow.nodes.some(
        (node) => node.id === blockId && node.kind === "message",
      )
    )
      throw new MediaError(
        422,
        "Вложение можно добавить только в блок сообщения.",
      );
    const name = decodeURIComponent(
      request.headers.get("x-file-name") ?? "file",
    );
    source = Readable.fromWeb(
      request.body as Parameters<typeof Readable.fromWeb>[0],
    );
    const attachment = await getMediaStore().save(
      { projectId, kind, name, size },
      source,
      AbortSignal.any([request.signal, AbortSignal.timeout(300000)]),
      authorize,
    );
    return Response.json(
      { attachment },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    source?.destroy();
    return apiFailure(error);
  }
}
