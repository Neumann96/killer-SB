import { telegramUpdateTypes } from "@killer-sb/domain/telegram-api-methods";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { getRepository } from "@killer-sb/server";
import { LocalEngine } from "@killer-sb/server/engine";
import { BroadcastDelivery } from "@killer-sb/server/broadcast-delivery";
import {
  TelegramClient,
  TelegramError,
  type TelegramUpdate,
} from "@killer-sb/server/telegram";
const repo = getRepository(),
  owner = randomUUID();
const leaseDeadline = Date.now() + 15000;
while (!(await repo.lease(owner))) {
  if (Date.now() > leaseDeadline)
    throw new Error("Обработчик flowbot уже запущен.");
  await delay(500);
}
const engine = new LocalEngine(repo);
const broadcasts = new BroadcastDelivery(repo);
await engine.recover();
let stopped = false;
const loops = new Map<string, Promise<void>>();
async function poll(id: string) {
  try {
    const api = new TelegramClient(await repo.token(id));
    while (!stopped && (await repo.bot(id))?.enabled) {
      try {
        const bot = (await repo.bot(id))!;
        if (bot.cooldown > Date.now()) {
          await delay(500);
          continue;
        }
        const updates = await api.call<TelegramUpdate[]>(
          "getUpdates",
          {
            offset: bot.offset,
            timeout: 15,
            allowed_updates: telegramUpdateTypes,
          },
          20000,
        );
        for (const update of updates) {
          if (!stopped && (await repo.bot(id))?.enabled)
            await engine.ingest(id, update);
        }
      } catch (error) {
        if (
          error instanceof TelegramError &&
          (error.code === 401 || error.code === 409)
        ) {
          await repo.pause(id, error.message);
          break;
        }
        if (error instanceof TelegramError && error.code === 429)
          await repo.db
            .prepare("UPDATE bots SET cooldown=? WHERE id=?")
            .run(Date.now() + Math.max(1, error.retryAfter) * 1000, id);
        await delay(1500);
      }
    }
  } finally {
    loops.delete(id);
  }
}

let renewing = false;
const heartbeat = setInterval(async () => {
  if (renewing) return;
  renewing = true;
  try {
    if (!(await repo.lease(owner))) stopped = true;
  } catch {
    stopped = true;
    process.exitCode = 1;
  } finally {
    renewing = false;
  }
}, 3000);
function stop() {
  stopped = true;
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log("flowbot: обработчик готов");
// A bounded pool shares durable per-bot/chat limits. HTTP waits do not block every bot.
const senders = Array.from({ length: 4 }, async () => {
  while (!stopped) {
    try {
      if (!(await engine.drainOne())) await delay(150);
    } catch {
      console.error("flowbot: ошибка исполнения");
      await delay(1000);
    }
  }
});
try {
  while (!stopped) {
    for (const bot of await repo.bots())
      if (bot.enabled && !loops.has(bot.id)) {
        const pending = poll(bot.id).catch(() =>
          console.error("flowbot: polling failed"),
        );
        loops.set(bot.id, pending);
      }
    try {
      await broadcasts.tick();
    } catch {
      console.error("flowbot: ошибка исполнения");
      await delay(1000);
    }
    await delay(250);
  }
} finally {
  stopped = true;
  await Promise.allSettled(loops.values());
  await Promise.allSettled(senders);
  clearInterval(heartbeat);
  while (renewing) await delay(20);
  await repo.release(owner);
  await repo.db.close();
}
