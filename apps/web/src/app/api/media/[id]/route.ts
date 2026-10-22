import { Readable } from "node:stream";
import { getMediaStore, mediaMetadata } from "@killer-sb/server/media";
import { getCollaborationRepository } from "@killer-sb/server/collaboration";
import { getRepository } from "@killer-sb/server";
import { apiFailure, checkLocal, requireAccount } from "@/lib/server-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
async function serve(request: Request, context: Context) {
  try {
    checkLocal(request);
    const user = await requireAccount(request),
      { id } = await context.params;
    const media = await mediaMetadata(getRepository(), id);
    await getCollaborationRepository().permission(user.id, media.projectId);
    let start = 0,
      end = media.size - 1,
      partial = false;
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2]))
        return new Response(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${media.size}`,
            "Cache-Control": "no-store",
          },
        });
      if (match[1]) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      } else start = Math.max(0, media.size - Number(match[2]));
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        start > end ||
        start >= media.size
      )
        return new Response(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${media.size}`,
            "Cache-Control": "no-store",
          },
        });
      partial = true;
    }
    const headers = new Headers({
      "Content-Type": media.mimeType,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Content-Disposition": `${media.kind === "file" ? "attachment" : "inline"}; filename="file"; filename*=UTF-8''${encodeURIComponent(media.name).replaceAll("'", "%27")}`,
    });
    if (partial)
      headers.set("Content-Range", `bytes ${start}-${end}/${media.size}`);
    if (request.method === "HEAD")
      return new Response(null, { status: partial ? 206 : 200, headers });
    const iterator = await getMediaStore().open(
      media,
      start,
      end,
      request.signal,
    );
    return new Response(
      Readable.toWeb(Readable.from(iterator)) as ReadableStream<Uint8Array>,
      { status: partial ? 206 : 200, headers },
    );
  } catch (error) {
    return apiFailure(error);
  }
}
export const GET = serve;
export const HEAD = serve;
