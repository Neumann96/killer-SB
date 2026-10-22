import { getRepository } from "@killer-sb/server";
import { checkLocal } from "@/lib/server-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    checkLocal(request);
    const repo = getRepository();
    await repo.db.prepare("SELECT 1").get();
    return Response.json(
      {
        status: "ok",
        database: repo.db.dialect,
        worker: await repo.workerOnline(),
        release: process.env.FLOWBOT_RELEASE ?? "development",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
