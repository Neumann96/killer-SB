import { randomUUID } from "node:crypto";
import { createBlock, type Flow, type Publication } from "@killer-sb/domain";
import { type Broadcast } from "@killer-sb/domain/broadcasts";
import { LocalRepository, type Session } from "./index";

type Campaign = {
  id: string;
  project_id: string;
  state: string;
  payload: string;
  started_at: number | null;
  fanout_done: number;
};
type Counts = {
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  unknown_count: number;
};
const batchSize = 100,
  windowSize = 500;

// Coordinates durable campaigns. Actual Telegram requests use LocalEngine and its shared limiter.
export class BroadcastDelivery {
  constructor(private repo: LocalRepository) {}
  async tick(now = Date.now()): Promise<boolean> {
    return this.repo.transaction(async () => {
      const db = this.repo.db;
      const campaign = (await db
        .prepare(
          "SELECT b.*,r.started_at,r.fanout_done FROM broadcasts b JOIN broadcast_runs r ON r.broadcast_id=b.id WHERE b.deleted_at IS NULL AND r.finished_at IS NULL AND ((b.state='scheduled' AND b.scheduled_at<=?) OR b.state='processing' OR b.state='stopped') ORDER BY b.updated_at,b.id LIMIT 1",
        )
        .get(now)) as Campaign | undefined;
      if (!campaign) return false;
      const item = this.repo.decode<Broadcast>(
        campaign.payload,
        `broadcast:${campaign.project_id}:${campaign.id}`,
      );
      if (campaign.state === "scheduled") {
        // One SQL snapshot freezes membership without loading the audience into Node memory.
        await db
          .prepare(
            "INSERT OR IGNORE INTO broadcast_deliveries(broadcast_id,session_id,bot_id,state) SELECT ?,s.id,s.bot_id,'unscanned' FROM sessions s JOIN bots b ON b.id=s.bot_id WHERE b.project_id=? AND s.bot_id IN (SELECT value FROM json_each(?))",
          )
          .run(campaign.id, campaign.project_id, JSON.stringify(item.botIds));
        await db
          .prepare(
            "UPDATE broadcast_runs SET started_at=? WHERE broadcast_id=?",
          )
          .run(now, campaign.id);
        await db
          .prepare(
            "UPDATE broadcasts SET state='processing',revision=revision+1 WHERE id=?",
          )
          .run(campaign.id);
        campaign.state = "processing";
      }
      if (campaign.state === "stopped") {
        await db
          .prepare(
            "UPDATE broadcast_deliveries SET state='excluded' WHERE broadcast_id=? AND state='unscanned'",
          )
          .run(campaign.id);
        await db
          .prepare(
            "UPDATE broadcast_runs SET fanout_done=1 WHERE broadcast_id=?",
          )
          .run(campaign.id);
        campaign.fanout_done = 1;
      }
      // A disabled/deleted bot must not leave its initial deliveries pending forever.
      const disabled = await db
        .prepare(
          "UPDATE jobs SET state='failed' WHERE state='pending' AND id IN (SELECT d.job_id FROM broadcast_deliveries d LEFT JOIN bots b ON b.id=d.bot_id WHERE d.broadcast_id=? AND (b.id IS NULL OR b.enabled=0))",
        )
        .run(campaign.id);
      if (disabled.changes)
        await this.error(
          campaign.id,
          "Бот остановлен или недоступен. Проверьте подключение.",
        );

      const finished = (await db
        .prepare(
          "SELECT d.job_id,j.state FROM broadcast_deliveries d JOIN jobs j ON j.id=d.job_id WHERE d.broadcast_id=? AND d.state='pending' AND j.state IN ('done','failed','unknown','cancelled') LIMIT ?",
        )
        .all(campaign.id, windowSize)) as { job_id: string; state: string }[];
      const increments = { sent: 0, failed: 0, skipped: 0, unknown: 0 };
      for (const job of finished) {
        const state =
          job.state === "done"
            ? "sent"
            : job.state === "cancelled"
              ? "skipped"
              : (job.state as "failed" | "unknown");
        await db
          .prepare(
            "UPDATE broadcast_deliveries SET state=? WHERE job_id=? AND state='pending'",
          )
          .run(state, job.job_id);
        increments[state]++;
      }
      await db
        .prepare(
          "UPDATE broadcast_runs SET sent_count=sent_count+?,failed_count=failed_count+?,skipped_count=skipped_count+?,unknown_count=unknown_count+? WHERE broadcast_id=?",
        )
        .run(
          increments.sent,
          increments.failed,
          increments.skipped,
          increments.unknown,
          campaign.id,
        );
      if (increments.unknown)
        await this.error(
          campaign.id,
          "Результат части отправок неизвестен. Автоматического повтора не будет, чтобы не отправить дубликат.",
        );
      else if (increments.failed)
        await this.error(
          campaign.id,
          "Не все сообщения отправлены. Часть получателей или содержимое сообщения недоступны для Telegram.",
        );

      let counts = await this.counts(campaign.id);
      const pending =
        counts.recipient_count -
        counts.sent_count -
        counts.failed_count -
        counts.skipped_count -
        counts.unknown_count;
      if (
        campaign.state === "processing" &&
        !campaign.fanout_done &&
        pending < windowSize
      ) {
        const audience = (await db
          .prepare(
            "SELECT session_id,bot_id FROM broadcast_deliveries WHERE broadcast_id=? AND state='unscanned' ORDER BY session_id LIMIT ?",
          )
          .all(campaign.id, Math.min(batchSize, windowSize - pending))) as {
          session_id: string;
          bot_id: string;
        }[];
        const flows = new Map<string, { id: string; root: string }>();
        for (const entry of audience) {
          const contact = await this.repo.session(entry.session_id);
          if (!contact || contact.stopped) {
            await db
              .prepare(
                "UPDATE broadcast_deliveries SET state='excluded' WHERE broadcast_id=? AND session_id=?",
              )
              .run(campaign.id, entry.session_id);
            continue;
          }
          const bot = await this.repo.bot(entry.bot_id);
          if (!bot?.enabled || bot.project_id !== campaign.project_id) {
            await db
              .prepare(
                "UPDATE broadcast_deliveries SET state='failed' WHERE broadcast_id=? AND session_id=?",
              )
              .run(campaign.id, entry.session_id);
            await db
              .prepare(
                "UPDATE broadcast_runs SET recipient_count=recipient_count+1,failed_count=failed_count+1 WHERE broadcast_id=?",
              )
              .run(campaign.id);
            await this.error(
              campaign.id,
              "Бот остановлен или недоступен. Запустите его из конструктора перед новой рассылкой.",
            );
            continue;
          }
          let flow = flows.get(entry.bot_id);
          if (!flow) {
            flow = await this.publication(campaign, item, entry.bot_id, now);
            flows.set(entry.bot_id, flow);
          }
          const key = this.repo.privateLookup(
            `broadcast:${campaign.id}:${entry.session_id}`,
          );
          const session: Session = {
            ...contact,
            contactKey: entry.session_id,
            broadcastId: campaign.id,
            flowId: flow.id,
            runId: randomUUID(),
            nodeId: flow.root,
            step: 0,
            waiting: false,
          };
          await this.repo.putSession(key, entry.bot_id, session);
          await this.repo.queue(entry.bot_id, key, session, now);
          await db
            .prepare(
              "UPDATE broadcast_deliveries SET job_id=?,state='pending' WHERE broadcast_id=? AND session_id=?",
            )
            .run(`${session.runId}:0`, campaign.id, entry.session_id);
          await db
            .prepare(
              "UPDATE broadcast_runs SET recipient_count=recipient_count+1 WHERE broadcast_id=?",
            )
            .run(campaign.id);
        }
        const unscanned = await db
          .prepare(
            "SELECT 1 FROM broadcast_deliveries WHERE broadcast_id=? AND state='unscanned' LIMIT 1",
          )
          .get(campaign.id);
        if (!unscanned) {
          await db
            .prepare(
              "UPDATE broadcast_runs SET fanout_done=1 WHERE broadcast_id=?",
            )
            .run(campaign.id);
          campaign.fanout_done = 1;
        }
      }
      counts = await this.counts(campaign.id);
      const terminal =
        counts.sent_count +
        counts.failed_count +
        counts.skipped_count +
        counts.unknown_count;
      if (campaign.fanout_done && terminal === counts.recipient_count) {
        if (!counts.recipient_count && campaign.state !== "stopped")
          await this.error(
            campaign.id,
            "Нет получателей. Пользователь должен запустить выбранного бота в Flowbot; отписавшиеся через /stop исключены. Подключение токена не переносит прежнюю базу.",
          );
        const state =
          campaign.state === "stopped"
            ? "stopped"
            : counts.failed_count || counts.unknown_count || !counts.sent_count
              ? "error"
              : "sent";
        if (
          !counts.sent_count &&
          counts.skipped_count &&
          !counts.failed_count &&
          !counts.unknown_count
        )
          await this.error(
            campaign.id,
            "Все получатели отписались или их отправки отменены.",
          );
        await db
          .prepare(
            "UPDATE broadcast_runs SET finished_at=? WHERE broadcast_id=?",
          )
          .run(now, campaign.id);
        await db
          .prepare(
            "UPDATE broadcasts SET state=?,updated_at=?,revision=revision+1 WHERE id=?",
          )
          .run(state, now, campaign.id);
      } else
        await db
          .prepare("UPDATE broadcasts SET updated_at=? WHERE id=?")
          .run(now, campaign.id);
      return true;
    });
  }
  private counts(id: string): Promise<Counts> {
    return this.repo.db
      .prepare(
        "SELECT recipient_count,sent_count,failed_count,skipped_count,unknown_count FROM broadcast_runs WHERE broadcast_id=?",
      )
      .get(id);
  }
  private error(id: string, message: string) {
    return this.repo.db
      .prepare(
        "UPDATE broadcast_runs SET error=? WHERE broadcast_id=? AND error IS NULL",
      )
      .run(message, id);
  }
  private async publication(
    campaign: Campaign,
    item: Broadcast,
    botId: string,
    now: number,
  ) {
    const id = `broadcast:${campaign.id}:${botId}`;
    const previous = await this.repo.publication(id);
    if (previous) return { id, root: item.source?.blockId ?? "message" };
    const stored = await this.repo.db
      .prepare(
        "SELECT payload FROM broadcast_sources WHERE broadcast_id=? AND project_id=?",
      )
      .get(campaign.id, campaign.project_id);
    const flow: Flow = stored
      ? this.repo.decode(
          stored.payload,
          `broadcast-source:${campaign.project_id}:${campaign.id}`,
        )
      : {
          schemaVersion: 1,
          id,
          title: "Рассылка",
          nodes: [
            {
              ...createBlock("message", "message", { x: 0, y: 0 }),
              text: item.text,
              textFormat: item.textFormat,
              attachment: item.attachment,
              buttons: item.buttons ?? [],
            },
          ],
          edges: [],
        };
    const root = item.source?.blockId ?? "message";
    // Only this message is broadcast. A clicked transition can continue the captured scenario.
    flow.edges = flow.edges.filter(
      (edge) => edge.source !== root || edge.sourceHandle !== "next",
    );
    const publication: Publication = {
      number: 1,
      createdAt: new Date(now).toISOString(),
      flow,
    };
    await this.repo.db
      .prepare("INSERT OR IGNORE INTO flows(id,bot_id,payload) VALUES(?,?,?)")
      .run(id, botId, this.repo.encode(publication, `flow:${id}`));
    return { id, root };
  }
}
