import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { getRepository } from "@killer-sb/server";
import { LocalEngine } from "@killer-sb/server/engine";
import {
  TelegramClient,
  TelegramError,
  type TelegramUpdate,
} from "@killer-sb/server/telegram";

const repo = getRepository(),
  owner = randomUUID();
const leaseDeadline = Date.now() + 15000;
while (!repo.lease(owner)) {
  if (Date.now() > leaseDeadline)
    throw new Error("Обработчик flowbot уже запущен.");
  await delay(500);
}
const engine = new LocalEngine(repo);
engine.recover();
let stopped = false;
const loops = new Set<string>();
async function poll(id: string) {
  const api = new TelegramClient(repo.token(id));
  try {
    while (!stopped && repo.bot(id)?.enabled) {
      try {
        const bot = repo.bot(id)!;
        if (bot.cooldown > Date.now()) {
          await delay(500);
          continue;
        }
        const updates = await api.call<TelegramUpdate[]>(
          "getUpdates",
          {
            offset: bot.offset,
            timeout: 15,
            allowed_updates: ["message", "callback_query"],
          },
          20000,
        );
        for (const update of updates) {
          if (!stopped && repo.bot(id)?.enabled)
            await engine.ingest(id, update);
        }
      } catch (error) {
        if (
          error instanceof TelegramError &&
          (error.code === 401 || error.code === 409)
        ) {
          repo.pause(id, error.message);
          break;
        }
        if (error instanceof TelegramError && error.code === 429)
          repo.db
            .prepare("UPDATE bots SET cooldown=? WHERE id=?")
            .run(Date.now() + Math.max(1, error.retryAfter) * 1000, id);
        await delay(1500);
      }
    }
  } finally {
    loops.delete(id);
  }
}
const heartbeat = setInterval(() => {
  if (!repo.lease(owner)) stopped = true;
}, 3000);
function stop() {
  stopped = true;
  clearInterval(heartbeat);
  repo.release(owner);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log("flowbot: обработчик готов");
while (!stopped) {
  for (const bot of repo.bots())
    if (bot.enabled && !loops.has(bot.id)) {
      loops.add(bot.id);
      void poll(bot.id);
    }
  try {
    if (!(await engine.drainOne())) await delay(150);
  } catch {
    console.error("flowbot: ошибка локального исполнения");
    await delay(1000);
  }
}
