import { getRepository } from "@killer-sb/server";
import { openCodeLink } from "@killer-sb/server/code-links";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function resolve(params: Promise<{ id: string }>, consume: boolean) {
  const { id } = await params;
  const url = await openCodeLink(getRepository(), id, consume);
  if (!url)
    return new Response("Ссылка недоступна или срок её действия истёк.", {
      status: 410,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return resolve(params, true);
}
export async function HEAD(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return resolve(params, false);
}
