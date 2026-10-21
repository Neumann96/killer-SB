import { randomUUID } from "node:crypto";
import { delayDurationMs, nextBlock } from "@killer-sb/domain";
import { LocalRepository, type Job, type Session } from "./index";
import { TelegramClient, TelegramError, type TelegramUpdate } from "./telegram";

export class LocalEngine {
  constructor(
    private repo: LocalRepository,
    private apiFor: (id: string) => TelegramClient = (id) =>
      new TelegramClient(repo.token(id)),
  ) {}
  async ingest(botId: string, update: TelegramUpdate) {
    const callback = update.callback_query;
    const callbackId = callback?.id;
    let callbackText = "Кнопка больше не активна";
    this.repo.transaction(() => {
      const bot = this.repo.bot(botId);
      if (!bot?.enabled || !bot.active_flow) return;
      const inserted = this.repo.db
        .prepare("INSERT OR IGNORE INTO updates VALUES(?,?)")
        .run(botId, update.update_id);
      if (!inserted.changes) return;
      this.repo.db
        .prepare("UPDATE bots SET offset=max(offset,?) WHERE id=?")
        .run(update.update_id + 1, botId);
      const message = update.message;
      if (
        message?.chat.type === "private" &&
        message.text &&
        message.date * 1000 + 999 >= bot.activated_at
      ) {
        const key = this.repo.sessionKey(botId, message.chat.id);
        const previous = this.repo.session(key);
        const flow = this.repo.publication(bot.active_flow)!.flow;
        const command = message.text.trim().replace(/^\/(\w+)@\w+/, "/$1");
        const start = flow.nodes.find((n) => n.kind === "start");
        const stopped = command === "/stop";
        if (
          !stopped &&
          (!start ||
            !(
              command === start.text.trim() ||
              (start.text.trim() === "/start" && command.startsWith("/start "))
            ))
        )
          return;
        const session: Session = {
          chatId: message.chat.id,
          firstName: message.from?.first_name ?? "",
          username: message.from?.username ?? "",
          flowId: bot.active_flow,
          runId: randomUUID(),
          nodeId: stopped ? "__stop__" : start!.id,
          step: 0,
          waiting: false,
          tags: previous?.tags ?? [],
          stopped,
        };
        this.repo.db
          .prepare(
            "UPDATE jobs SET state='cancelled' WHERE session_id=? AND state='pending'",
          )
          .run(key);
        this.repo.putSession(key, botId, session);
        this.repo.queue(botId, key, session);
      } else if (
        callback?.message?.chat.type === "private" &&
        callback.from.id === callback.message.chat.id &&
        callback.data
      ) {
        const ticket = this.repo.readTicket(callback.data);
        const key = this.repo.sessionKey(botId, callback.message.chat.id);
        const session = this.repo.session(key);
        if (
          !ticket ||
          !session ||
          session.stopped ||
          !session.waiting ||
          ticket.sessionId !== key ||
          ticket.runId !== session.runId ||
          ticket.nodeId !== session.nodeId
        )
          return;
        const flow = this.repo.publication(session.flowId)!.flow;
        session.nodeId =
          nextBlock(flow, ticket.nodeId, ticket.handle)?.id ?? null;
        session.waiting = false;
        session.step++;
        this.repo.putSession(key, botId, session);
        this.repo.queue(botId, key, session);
        this.repo.db
          .prepare("DELETE FROM tickets WHERE id=?")
          .run(callback.data);
        callbackText = "";
      }
    });
    if (callbackId) {
      try {
        await this.apiFor(botId).call("answerCallbackQuery", {
          callback_query_id: callbackId,
          text: callbackText || undefined,
        });
      } catch {}
    }
  }
  recover() {
    this.repo.db
      .prepare(
        "UPDATE bots SET last_error='Результат отправки при перезапуске неизвестен. Автоматический повтор остановлен.' WHERE id IN (SELECT bot_id FROM jobs WHERE state='sending')",
      )
      .run();
    this.repo.db
      .prepare("UPDATE jobs SET state='unknown' WHERE state='sending'")
      .run();
    this.repo.db
      .prepare("UPDATE jobs SET state='pending' WHERE state='running'")
      .run();
  }
  private finish(
    job: Job,
    session: Session,
    next: string | null,
    delay = 0,
    waiting = false,
  ) {
    this.repo.transaction(() => {
      session.nodeId = waiting ? job.node_id : next;
      session.waiting = waiting;
      if (next) session.step++;
      this.repo.putSession(job.session_id, job.bot_id, session);
      this.repo.db
        .prepare("UPDATE jobs SET state='done' WHERE id=?")
        .run(job.id);
      if (next)
        this.repo.queue(
          job.bot_id,
          job.session_id,
          session,
          Date.now() + delay,
        );
    });
  }
  async drainOne(now = Date.now()): Promise<boolean> {
    const job = this.repo.db
      .prepare(
        "SELECT jobs.* FROM jobs JOIN bots ON bots.id=jobs.bot_id WHERE state='pending' AND due<=? AND bots.enabled=1 AND bots.cooldown<=? ORDER BY due LIMIT 1",
      )
      .get(now, now) as Job | undefined;
    if (!job) return false;
    const session = this.repo.session(job.session_id);
    if (
      !session ||
      session.runId !== job.run_id ||
      session.step !== job.step ||
      (session.stopped && job.node_id !== "__stop__")
    ) {
      this.repo.db
        .prepare("UPDATE jobs SET state='cancelled' WHERE id=?")
        .run(job.id);
      return true;
    }
    const flow = this.repo.publication(job.flow_id)?.flow;
    const node = flow?.nodes.find((n) => n.id === job.node_id);
    if ((!node && job.node_id !== "__stop__") || session.step > 64) {
      this.repo.db
        .prepare("UPDATE jobs SET state='failed' WHERE id=?")
        .run(job.id);
      return true;
    }
    const sends = node?.kind === "message" || job.node_id === "__stop__";
    if (sends) {
      const available = this.repo.reserve(job.bot_id, job.session_id, now);
      if (available > now) {
        this.repo.db
          .prepare("UPDATE jobs SET due=? WHERE id=?")
          .run(available, job.id);
        return true;
      }
    }
    this.repo.db
      .prepare("UPDATE jobs SET state='running' WHERE id=? AND state='pending'")
      .run(job.id);
    try {
      if (sends) {
        const text =
          job.node_id === "__stop__"
            ? "Вы отписались от сообщений. Чтобы начать снова, отправьте /start."
            : node!.text
                .replaceAll("{first_name}", session.firstName)
                .replaceAll("{username}", session.username);
        if (text.length > (node?.attachment ? 1024 : 4096))
          throw new TelegramError(
            400,
            "Сообщение после подстановки переменных слишком длинное.",
          );
        const keyboard = node?.buttons.map((button) => [
          {
            text: button.label,
            callback_data: this.repo.ticket({
              sessionId: job.session_id,
              runId: session.runId,
              nodeId: node.id,
              handle: button.id,
            }),
          },
        ]);
        const params: Record<string, unknown> = {
          chat_id: session.chatId,
          ...(keyboard?.length
            ? { reply_markup: { inline_keyboard: keyboard } }
            : {}),
        };
        let method = "sendMessage";
        if (node?.attachment) {
          const media = {
            image: ["sendPhoto", "photo"],
            video: ["sendVideo", "video"],
            audio: ["sendAudio", "audio"],
            file: ["sendDocument", "document"],
          }[node.attachment.kind];
          method = media[0];
          params[media[1]] = node.attachment.url;
          if (text) params.caption = text;
        } else params.text = text;
        this.repo.db
          .prepare("UPDATE jobs SET state='sending' WHERE id=?")
          .run(job.id);
        if (node?.buttons.length) {
          session.waiting = true;
          this.repo.putSession(job.session_id, job.bot_id, session);
        }
        await this.apiFor(job.bot_id).call(method, params);
        // A new /start or /stop may arrive while Telegram is processing the request.
        const current = this.repo.session(job.session_id);
        if (current?.runId !== session.runId || current?.step !== job.step) {
          this.repo.db
            .prepare("UPDATE jobs SET state='done' WHERE id=?")
            .run(job.id);
          return true;
        }
        this.finish(
          job,
          session,
          node && !node.buttons.length
            ? (nextBlock(flow!, node.id)?.id ?? null)
            : null,
          0,
          Boolean(node?.buttons.length),
        );
      } else if (node!.kind === "action") {
        session.tags = [...new Set([...session.tags, node!.tag])];
        this.finish(job, session, nextBlock(flow!, node!.id)?.id ?? null);
      } else if (node!.kind === "condition")
        this.finish(
          job,
          session,
          nextBlock(
            flow!,
            node!.id,
            session.tags.includes(node!.tag) ? "yes" : "no",
          )?.id ?? null,
        );
      else
        this.finish(
          job,
          session,
          nextBlock(flow!, node!.id)?.id ?? null,
          node!.kind === "delay" ? delayDurationMs(node!) : 0,
        );
    } catch (error) {
      const apiError =
        error instanceof TelegramError
          ? error
          : new TelegramError(0, "Не удалось подтвердить результат отправки.");
      const retry = apiError.code === 429 && job.attempts < 10;
      if (retry) {
        const due = Date.now() + Math.max(1, apiError.retryAfter) * 1000;
        this.repo.db
          .prepare(
            "UPDATE jobs SET state='pending',due=?,attempts=attempts+1 WHERE id=?",
          )
          .run(due, job.id);
        this.repo.db
          .prepare("UPDATE bots SET cooldown=? WHERE id=?")
          .run(due, job.bot_id);
      } else
        this.repo.db
          .prepare("UPDATE jobs SET state=? WHERE id=?")
          .run(
            apiError.code === 0 || apiError.code >= 500 ? "unknown" : "failed",
            job.id,
          );
      this.repo.db
        .prepare("UPDATE bots SET last_error=? WHERE id=?")
        .run(apiError.message, job.bot_id);
      if (apiError.code === 401 || apiError.code === 409)
        this.repo.pause(job.bot_id, apiError.message);
      if (apiError.code === 403) {
        session.stopped = true;
        this.repo.putSession(job.session_id, job.bot_id, session);
      }
    }
    return true;
  }
}
