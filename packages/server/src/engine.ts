import { randomUUID } from "node:crypto";
import {
  delayDurationMs,
  findStartBlock,
  normalizeStartInput,
  nextBlock,
  messageTextLimit,
  transitionButtons,
} from "@killer-sb/domain";
import {
  parseTelegramText,
  renderMessageText,
  isTelegramUrl,
} from "@killer-sb/domain/telegram-text";
import { LocalRepository, type Job, type Session } from "./index";
import {
  TelegramClient,
  TelegramError,
  type TelegramUpdate,
  type TelegramUpload,
} from "./telegram";
import { MediaStore, MediaError, mediaMetadata } from "./media";
import { CodeError } from "@killer-sb/domain/code";
import { executeJobCode, sessionCodeVariables } from "./code-runtime";
import {
  routeTelegramEvent,
  telegramEventContext,
  inlineBotResults,
} from "./telegram-events";
import { rememberTelegramMessage } from "./code-message-history";
import { codeProjectScope, readCodeProject } from "./code-project";
import { validCodeCheckout } from "./code-payments";
import {
  migrateContactLabels,
  contactCodeLabels,
  codeDataEffect,
} from "./code-data";
export class LocalEngine {
  constructor(
    private repo: LocalRepository,
    private apiFor: (
      id: string,
    ) => TelegramClient | Promise<TelegramClient> = async (id) =>
      new TelegramClient(await repo.token(id)),
    private mediaStore?: MediaStore,
  ) {}
  async ingest(botId: string, update: TelegramUpdate) {
    const callback = update.callback_query;
    const callbackId = callback?.id;
    let callbackText = "Кнопка больше не активна";
    let customCallback = false;
    let accepted = false,
      inlineAnswer: { id: string; results: unknown[] } | null = null;
    let checkoutAnswer: { id: string; ok: boolean } | null = null;
    await this.repo.transaction(async () => {
      const bot = await this.repo.bot(botId);
      if (!bot?.enabled || !bot.active_flow) return;
      const inserted = await this.repo.db
        .prepare("INSERT OR IGNORE INTO updates VALUES(?,?)")
        .run(botId, update.update_id);
      if (!inserted.changes) return;
      accepted = true;
      await this.repo.db
        .prepare("UPDATE bots SET offset=max(offset,?) WHERE id=?")
        .run(update.update_id + 1, botId);
      const message = update.message;
      if (
        message?.chat.type === "private" &&
        message.text &&
        message.date * 1000 + 999 >= bot.activated_at
      ) {
        const key = this.repo.sessionKey(botId, message.chat.id);
        const previous = await this.repo.session(key);
        const flow = (await this.repo.publication(bot.active_flow))!.flow;
        const command = normalizeStartInput(message.text);
        const start = findStartBlock(flow.nodes, command);
        const stopped = command === "/stop";
        const pause = await this.repo.db
          .prepare(
            "SELECT until_at FROM code_pauses WHERE bot_id=? AND contact_key=?",
          )
          .get(botId, key);
        if (pause?.until_at > Date.now() && !stopped && command !== "/start")
          return;
        if (command === "/start")
          await this.repo.db
            .prepare("DELETE FROM code_pauses WHERE bot_id=? AND contact_key=?")
            .run(botId, key);
        if (!stopped && !start) {
          await routeTelegramEvent(this.repo, bot, update);
          return;
        }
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
          variables: previous?.variables ?? {},
          telegramUpdate: JSON.parse(JSON.stringify(update)),
          eventVariables: telegramEventContext(update)?.vars,
        };
        await this.repo.db
          .prepare(
            "UPDATE jobs SET state='cancelled' WHERE session_id=? AND state='pending'",
          )
          .run(key);
        await this.repo.putSession(key, botId, session);
        await this.repo.queue(botId, key, session);
      } else if (callback?.message?.chat && callback.data) {
        const ticket = await this.repo.readTicket(callback.data);
        const contactKey = this.repo.sessionKey(botId, callback.from.id);
        const key = ticket?.sessionId ?? contactKey;
        const session = await this.repo.session(key);
        const contact =
          key === contactKey ? session : await this.repo.session(contactKey);
        const event = Boolean(
          session?.eventExecution &&
          session.eventVariables?.user_id === callback.from.id,
        );
        if (
          !ticket ||
          !session ||
          (!contact && !event) ||
          contact?.stopped ||
          (!event && callback.from.id !== callback.message.chat.id) ||
          session.chatId !== callback.message.chat.id ||
          (key !== contactKey && session.contactKey !== contactKey && !event) ||
          session.stopped ||
          !session.waiting ||
          ticket.sessionId !== key ||
          ticket.runId !== session.runId ||
          ticket.nodeId !== session.nodeId
        ) {
          customCallback = await routeTelegramEvent(this.repo, bot, update);
          return;
        }
        const flow = (await this.repo.publication(session.flowId))!.flow;
        session.nodeId =
          nextBlock(flow, ticket.nodeId, ticket.handle)?.id ?? null;
        session.waiting = false;
        session.telegramUpdate = JSON.parse(JSON.stringify(update));
        const eventVars = telegramEventContext(update)?.vars;
        session.eventVariables = {
          ...session.eventVariables,
          ...eventVars,
          business_connection_id:
            eventVars?.business_connection_id ??
            session.eventVariables?.business_connection_id ??
            null,
          message_thread_id:
            eventVars?.message_thread_id ??
            session.eventVariables?.message_thread_id ??
            null,
        };
        session.step++;
        await this.repo.putSession(key, botId, session);
        await this.repo.queue(botId, key, session);
        await this.repo.db
          .prepare("DELETE FROM tickets WHERE id=?")
          .run(callback.data);
        callbackText = "";
      } else {
        customCallback = await routeTelegramEvent(this.repo, bot, update);
        const inline = update.inline_query as
          | {
              id: string;
              query: string;
              from: { id: number; first_name?: string; username?: string };
            }
          | undefined;
        const checkout = update.pre_checkout_query as
          | {
              id: string;
              invoice_payload: string;
              currency: string;
              total_amount: number;
            }
          | undefined;
        if (!customCallback && checkout)
          checkoutAnswer = {
            id: checkout.id,
            ok: await validCodeCheckout(this.repo, botId, checkout),
          };
        if (!customCallback && inline) {
          const project = await readCodeProject(
            this.repo,
            await codeProjectScope(this.repo, botId),
          );
          if (project.inline_bot)
            inlineAnswer = {
              id: inline.id,
              results: inlineBotResults(project.inline_bot, inline.query, {
                ...project,
                name: inline.from.first_name ?? "",
                username: inline.from.username ?? "",
              }),
            };
        }
      }
    });
    if (inlineAnswer) {
      const answer = inlineAnswer as { id: string; results: unknown[] };
      try {
        await (
          await this.apiFor(botId)
        ).call("answerInlineQuery", {
          inline_query_id: answer.id,
          results: answer.results,
          cache_time: 0,
          is_personal: true,
        });
      } catch {}
    }
    if (checkoutAnswer) {
      const answer = checkoutAnswer as { id: string; ok: boolean };
      try {
        await (
          await this.apiFor(botId)
        ).call(
          "answerPreCheckoutQuery",
          {
            pre_checkout_query_id: answer.id,
            ok: answer.ok,
            ...(answer.ok
              ? {}
              : {
                  error_message:
                    "Не удалось подтвердить счёт. Обратитесь к продавцу.",
                }),
          },
          5000,
        );
      } catch {}
    }
    if (callbackId && accepted && !customCallback) {
      try {
        await (
          await this.apiFor(botId)
        ).call("answerCallbackQuery", {
          callback_query_id: callbackId,
          text: callbackText || undefined,
        });
      } catch {}
    }
  }
  async recover() {
    await this.repo.db
      .prepare(
        "UPDATE bots SET last_error='Результат отправки при перезапуске неизвестен. Автоматический повтор остановлен.' WHERE id IN (SELECT bot_id FROM jobs WHERE state='sending')",
      )
      .run();
    await this.repo.db
      .prepare("UPDATE jobs SET state='unknown' WHERE state='sending'")
      .run();
    await this.repo.db
      .prepare("UPDATE jobs SET state='pending' WHERE state='running'")
      .run();
  }
  private async finish(
    job: Job,
    session: Session,
    next: string | null,
    delay = 0,
    waiting = false,
  ) {
    await this.repo.transaction(async () => {
      const updated = structuredClone(session);
      updated.nodeId = waiting ? job.node_id : next;
      updated.waiting = waiting;
      if (next) updated.step++;
      const current = await this.repo.session(job.session_id);
      if (current?.runId !== job.run_id || current.step !== job.step) {
        await this.repo.db
          .prepare("UPDATE jobs SET state='done' WHERE id=?")
          .run(job.id);
        return;
      }
      const subject = Number(session.eventVariables?.user_id ?? session.chatId);
      updated.tags = await contactCodeLabels(this.repo, job.bot_id, subject);
      if (session.contactKey) {
        const contact = await this.repo.session(session.contactKey);
        if (contact) {
          contact.tags = updated.tags;
          await this.repo.putSession(session.contactKey, job.bot_id, contact);
        }
      }
      await this.repo.putSession(job.session_id, job.bot_id, updated);
      await this.repo.db
        .prepare("UPDATE jobs SET state='done' WHERE id=?")
        .run(job.id);
      if (next)
        await this.repo.queue(
          job.bot_id,
          job.session_id,
          updated,
          Date.now() + delay,
        );
    });
  }
  async drainOne(now = Date.now()): Promise<boolean> {
    const prepared = await this.repo.transaction(async () => {
      const handled = { handled: true as const };
      const job = (await this.repo.db
        .prepare(
          "SELECT jobs.* FROM jobs JOIN bots ON bots.id=jobs.bot_id LEFT JOIN broadcast_deliveries d ON d.job_id=jobs.id LEFT JOIN code_urgent_jobs u ON u.job_id=jobs.id WHERE jobs.state='pending' AND due<=? AND bots.enabled=1 AND bots.cooldown<=? ORDER BY CASE WHEN u.job_id IS NOT NULL THEN -1 WHEN d.job_id IS NULL THEN 0 ELSE 1 END,due,jobs.id LIMIT 1",
        )
        .get(now, now)) as Job | undefined;
      if (!job) return null;
      const session = await this.repo.session(job.session_id);
      if (
        !session ||
        session.runId !== job.run_id ||
        session.step !== job.step ||
        (session.stopped && job.node_id !== "__stop__")
      ) {
        await this.repo.db
          .prepare("UPDATE jobs SET state='cancelled' WHERE id=?")
          .run(job.id);
        return handled;
      }
      if (session.contactKey) {
        const contact = await this.repo.session(session.contactKey);
        const initial = await this.repo.db
          .prepare(
            "SELECT b.state FROM broadcast_deliveries d JOIN broadcasts b ON b.id=d.broadcast_id WHERE d.job_id=?",
          )
          .get(job.id);
        if (
          !contact ||
          contact.stopped ||
          (initial && initial.state !== "processing")
        ) {
          await this.repo.db
            .prepare(
              "UPDATE jobs SET state='cancelled' WHERE id=? AND state='pending'",
            )
            .run(job.id);
          return handled;
        }
        session.tags = contact.tags;
      }
      const flow = (await this.repo.publication(job.flow_id))?.flow;
      const subject =
        typeof session.eventVariables?.user_id === "number"
          ? session.eventVariables.user_id
          : session.chatId;
      const subjectKey = this.repo.sessionKey(job.bot_id, subject);
      const personalContact = session.eventExecution
        ? await this.repo.session(subjectKey)
        : session;
      if (session.eventExecution && personalContact?.stopped) {
        await this.repo.db
          .prepare("UPDATE jobs SET state='cancelled' WHERE id=?")
          .run(job.id);
        return handled;
      }
      await migrateContactLabels(
        this.repo,
        job,
        subject,
        personalContact?.tags ?? session.tags,
      );
      session.tags = await contactCodeLabels(this.repo, job.bot_id, subject);
      const pause = await this.repo.db
        .prepare(
          "SELECT until_at FROM code_pauses WHERE bot_id=? AND contact_key=?",
        )
        .get(job.bot_id, subjectKey);
      if (pause?.until_at > now && job.node_id !== "__stop__") {
        await this.repo.db
          .prepare("UPDATE jobs SET due=? WHERE id=?")
          .run(pause.until_at, job.id);
        return handled;
      }
      const vars = await this.repo.db
        .prepare(
          "SELECT payload FROM code_contacts WHERE bot_id=? AND contact_key=?",
        )
        .get(job.bot_id, subjectKey);
      if (vars)
        session.variables = this.repo.decode(
          vars.payload,
          `code-contact:${job.bot_id}:${subjectKey}`,
        );
      const node = flow?.nodes.find((n) => n.id === job.node_id);
      if ((!node && job.node_id !== "__stop__") || session.step > 64) {
        await this.repo.db
          .prepare("UPDATE jobs SET state='failed' WHERE id=?")
          .run(job.id);
        return handled;
      }
      const sends = node?.kind === "message" || job.node_id === "__stop__";
      if (sends && !node?.code) {
        const available = await this.repo.reserve(
          job.bot_id,
          this.repo.sessionKey(job.bot_id, session.chatId),
          now,
        );
        if (available > now) {
          await this.repo.db
            .prepare("UPDATE jobs SET due=? WHERE id=?")
            .run(available, job.id);
          return handled;
        }
      }
      const claimed = await this.repo.db
        .prepare(
          "UPDATE jobs SET state='running' WHERE id=? AND state='pending'",
        )
        .run(job.id);
      if (!claimed.changes) return handled;
      return { handled: false as const, job, session, flow, node, sends };
    });
    if (!prepared) return false;
    if (prepared.handled) return true;
    const { job, session, flow, node, sends } = prepared;
    try {
      if (
        node?.code &&
        !(await executeJobCode(
          this.repo,
          job,
          session,
          node.code,
          this.apiFor,
          this.mediaStore,
        ))
      )
        return true;
      if (sends) {
        if (node?.code) {
          const due = await this.repo.reserve(
            job.bot_id,
            this.repo.sessionKey(job.bot_id, session.chatId),
            Date.now(),
          );
          if (due > Date.now()) {
            await this.repo.db
              .prepare("UPDATE jobs SET state='pending',due=? WHERE id=?")
              .run(due, job.id);
            return true;
          }
        }
        const messageVariables = sessionCodeVariables(
          session,
          Date.now(),
          await readCodeProject(
            this.repo,
            await codeProjectScope(this.repo, job.bot_id),
          ),
        );
        const text =
          job.node_id === "__stop__"
            ? "Вы отписались от сообщений. Чтобы начать снова, отправьте /start."
            : renderMessageText(node!.text, node!.textFormat, messageVariables);
        const content = parseTelegramText(text, node?.textFormat);
        if (content.error) throw new TelegramError(400, content.error);
        if (content.text.length > messageTextLimit)
          throw new TelegramError(
            400,
            "Сообщение после подстановки переменных слишком длинное.",
          );
        if (
          node?.code &&
          !text.trim() &&
          !node.attachment &&
          !node.buttons.length
        ) {
          await this.finish(
            job,
            session,
            nextBlock(flow!, node.id)?.id ?? null,
          );
          return true;
        }
        const keyboard = await Promise.all(
          (node?.buttons ?? []).map(async (button) => {
            const label = renderMessageText(
              button.label,
              "plain",
              messageVariables,
            );
            const url =
              button.action === "url"
                ? renderMessageText(
                    button.url!.trim(),
                    "plain",
                    messageVariables,
                  )
                : null;
            if (!label.trim() || label.length > 64)
              throw new CodeError(
                "Подпись кнопки после подстановки должна содержать от 1 до 64 символов",
              );
            if (url !== null && (!isTelegramUrl(url) || url.length > 2048))
              throw new CodeError(
                "Ссылка кнопки после подстановки недопустима",
              );
            return [
              {
                text: label,
                ...(button.style ? { style: button.style } : {}),
                ...(button.action === "url"
                  ? { url }
                  : {
                      callback_data: await this.repo.ticket({
                        sessionId: job.session_id,
                        runId: session.runId,
                        nodeId: node!.id,
                        handle: button.id,
                      }),
                    }),
              },
            ];
          }),
        );
        const params: Record<string, unknown> = {
          chat_id: session.chatId,
          ...(session.eventVariables?.business_connection_id
            ? {
                business_connection_id:
                  session.eventVariables.business_connection_id,
              }
            : {}),
          ...(session.eventVariables?.message_thread_id
            ? { message_thread_id: session.eventVariables.message_thread_id }
            : {}),
          ...(node?.textFormat === "html" ? { parse_mode: "HTML" } : {}),
          ...(keyboard?.length
            ? { reply_markup: { inline_keyboard: keyboard } }
            : {}),
        };
        let method = "sendMessage";
        let upload: TelegramUpload | undefined,
          uploadField = "";
        if (node?.attachment) {
          const media = {
            image: ["sendPhoto", "photo"],
            video: ["sendVideo", "video"],
            audio: ["sendAudio", "audio"],
            file: ["sendDocument", "document"],
          }[node.attachment.kind];
          method = media[0];
          params[media[1]] = node.attachment.url;
          if (node.attachment.mediaId) {
            const bot = await this.repo.bot(job.bot_id);
            const stored = await mediaMetadata(
              this.repo,
              node.attachment.mediaId,
              bot?.project_id ?? null,
            );
            if (stored.kind !== node.attachment.kind)
              throw new MediaError(422, "Тип вложения не совпадает с файлом.");
            const store = (this.mediaStore ??= new MediaStore(this.repo));
            const cached = await store.telegramFile(
              stored.id,
              job.bot_id,
              stored.kind,
            );
            if (cached) params[media[1]] = cached;
            else {
              uploadField = media[1];
              upload = {
                name: stored.name,
                mimeType: stored.mimeType,
                size: stored.size,
                body: await store.open(stored),
              };
              delete params[media[1]];
            }
          }
          if (text) params.caption = text;
        } else params.text = text;
        await this.repo.db
          .prepare("UPDATE jobs SET state='sending' WHERE id=?")
          .run(job.id);
        const waitsForButton = Boolean(node && transitionButtons(node).length);
        if (waitsForButton) {
          session.waiting = true;
          await this.repo.putSession(job.session_id, job.bot_id, session);
        }
        const api = await this.apiFor(job.bot_id);
        const sent = upload
          ? await api.upload<Record<string, any>>(
              method,
              params,
              uploadField,
              upload,
            )
          : await api.call<Record<string, any>>(method, params);
        if (typeof sent?.message_id === "number")
          session.lastMessageId = sent.message_id;
        await rememberTelegramMessage(
          this.repo,
          job.bot_id,
          session.chatId,
          sent,
        );
        if (upload && node?.attachment?.mediaId) {
          const value =
            node.attachment.kind === "image"
              ? sent?.photo?.at(-1)
              : sent?.[uploadField];
          if (typeof value?.file_id === "string") {
            try {
              await this.mediaStore!.rememberTelegramFile(
                node.attachment.mediaId,
                job.bot_id,
                node.attachment.kind,
                value.file_id,
              );
            } catch {
              console.error(
                "flowbot: could not cache Telegram media reference",
              );
            }
          }
        }
        // A new /start or /stop may arrive while Telegram is processing the request.
        const current = await this.repo.session(job.session_id);
        if (current?.runId !== session.runId || current?.step !== job.step) {
          await this.repo.db
            .prepare("UPDATE jobs SET state='done' WHERE id=?")
            .run(job.id);
          return true;
        }
        await this.finish(
          job,
          session,
          node && !waitsForButton
            ? (nextBlock(flow!, node.id)?.id ?? null)
            : null,
          0,
          waitsForButton,
        );
      } else if (node!.kind === "action") {
        await this.repo.transaction(async () => {
          const subject = Number(
            session.eventVariables?.user_id ?? session.chatId,
          );
          await codeDataEffect(
            this.repo,
            job,
            "create_label_if_not_exist",
            [node!.tag],
            subject,
          );
          await codeDataEffect(
            this.repo,
            job,
            "add_label",
            [node!.tag],
            subject,
          );
        });
        await this.finish(job, session, nextBlock(flow!, node!.id)?.id ?? null);
      } else if (node!.kind === "condition")
        await this.finish(
          job,
          session,
          nextBlock(
            flow!,
            node!.id,
            session.tags.includes(node!.tag) ? "yes" : "no",
          )?.id ?? null,
        );
      else
        await this.finish(
          job,
          session,
          nextBlock(flow!, node!.id)?.id ?? null,
          node!.kind === "delay" ? delayDurationMs(node!) : 0,
        );
    } catch (error) {
      const apiError =
        error instanceof TelegramError
          ? error
          : error instanceof MediaError || error instanceof CodeError
            ? new TelegramError(400, error.message)
            : new TelegramError(
                0,
                "Не удалось подтвердить результат отправки.",
              );
      const retry = apiError.code === 429 && job.attempts < 10;
      if (!retry)
        await this.repo.db
          .prepare("UPDATE code_contacts SET owner_job=NULL WHERE owner_job=?")
          .run(job.id);
      if (!retry)
        await this.repo.db
          .prepare("UPDATE code_projects SET owner_job=NULL WHERE owner_job=?")
          .run(job.id);
      if (retry) {
        const due = Date.now() + Math.max(1, apiError.retryAfter) * 1000;
        await this.repo.db
          .prepare(
            "UPDATE jobs SET state='pending',due=?,attempts=attempts+1 WHERE id=?",
          )
          .run(due, job.id);
        await this.repo.db
          .prepare("UPDATE bots SET cooldown=? WHERE id=?")
          .run(due, apiError.context?.botId ?? job.bot_id);
      } else
        await this.repo.db
          .prepare("UPDATE jobs SET state=? WHERE id=?")
          .run(
            apiError.code === 0 || apiError.code >= 500 ? "unknown" : "failed",
            job.id,
          );
      await this.repo.db
        .prepare("UPDATE bots SET last_error=? WHERE id=?")
        .run(apiError.message, job.bot_id);
      if (apiError.code === 401 || apiError.code === 409)
        await this.repo.pause(
          apiError.context?.botId ?? job.bot_id,
          apiError.message,
        );
      if (
        apiError.code === 403 &&
        (apiError.context
          ? apiError.context.privateDelivery
          : !session.eventExecution && session.chatId > 0)
      ) {
        await this.repo.transaction(async () => {
          for (const key of new Set([
            job.session_id,
            session.contactKey ?? job.session_id,
          ])) {
            const current = await this.repo.session(key);
            if (current) {
              current.stopped = true;
              await this.repo.putSession(key, job.bot_id, current);
            }
          }
        });
      }
    }
    return true;
  }
}
