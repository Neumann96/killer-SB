import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  broadcastInputSchema,
  broadcastFromBlockSchema,
  broadcastStates,
  type Broadcast,
  type BroadcastList,
  type BroadcastState,
} from "@killer-sb/domain/broadcasts";
import { type Flow } from "@killer-sb/domain";
import { parseTelegramText } from "@killer-sb/domain/telegram-text";
import { validateMediaReferences } from "./media";
import {
  CollaborationError,
  CollaborationRepository,
  getCollaborationRepository,
} from "./collaboration";

type Row = {
  id: string;
  project_id: string;
  revision: number;
  state: BroadcastState;
  created_at: number;
  updated_at: number;
  scheduled_at: number | null;
  payload: string;
  deleted_at: number | null;
};
const cursorSchema = z.object({
  at: z.number().int().nonnegative(),
  id: z.string().uuid(),
});
const revisionSchema = z.number().int().positive();
function invalid(message: string): never {
  throw new CollaborationError(422, message);
}

export class BroadcastRepository {
  constructor(readonly collaboration: CollaborationRepository) {}
  private get local() {
    return this.collaboration.repository;
  }
  private async decode(row: Row): Promise<Broadcast> {
    const run = await this.local.db
      .prepare("SELECT * FROM broadcast_runs WHERE broadcast_id=?")
      .get(row.id);
    const payload = this.local.decode<
      Pick<Broadcast, "name" | "text" | "botIds" | "author"> &
        Partial<
          Pick<Broadcast, "textFormat" | "attachment" | "buttons" | "source">
        >
    >(row.payload, `broadcast:${row.project_id}:${row.id}`);
    return {
      textFormat: "plain",
      attachment: null,
      buttons: [],
      source: null,
      ...payload,
      id: row.id,
      revision: row.revision,
      state: row.state,
      scheduledAt: row.scheduled_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      recipientCount: run ? run.recipient_count : null,
      delivery: run
        ? {
            startedAt: run.started_at,
            finishedAt: run.finished_at,
            preparing: !run.fanout_done,
            sent: run.sent_count,
            failed: run.failed_count,
            skipped: run.skipped_count,
            unknown: run.unknown_count,
            error: run.error,
          }
        : null,
    };
  }
  private async row(projectId: string, id: string): Promise<Row> {
    const row = (await this.local.db
      .prepare(
        "SELECT * FROM broadcasts WHERE project_id=? AND id=? AND deleted_at IS NULL",
      )
      .get(projectId, id)) as Row | undefined;
    if (!row) throw new CollaborationError(404, "Рассылка не найдена.");
    return row;
  }
  async get(userId: string, projectId: string, id: string) {
    await this.collaboration.permission(userId, projectId);
    return this.decode(await this.row(projectId, id));
  }
  async list(
    userId: string,
    projectId: string,
    input: {
      cursor?: string;
      state?: string;
      query?: string;
      limit?: number;
    } = {},
  ): Promise<BroadcastList> {
    await this.collaboration.permission(userId, projectId);
    const limit = z
      .number()
      .int()
      .min(1)
      .max(100)
      .parse(input.limit ?? 50);
    const state =
      input.state && input.state !== "all"
        ? z.enum(broadcastStates).parse(input.state)
        : null;
    const query = z
      .string()
      .max(120)
      .parse(input.query ?? "")
      .trim()
      .toLocaleLowerCase("ru-RU");
    let cursor: z.infer<typeof cursorSchema> | null = null;
    if (input.cursor) {
      try {
        if (input.cursor.length > 300) throw new Error();
        cursor = cursorSchema.parse(
          JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")),
        );
      } catch {
        invalid("Некорректная страница списка.");
      }
    }
    const counts: BroadcastList["counts"] = {
      all: 0,
      draft: 0,
      scheduled: 0,
      processing: 0,
      sent: 0,
      stopped: 0,
      error: 0,
    };
    for (const entry of (await this.local.db
      .prepare(
        "SELECT state,COUNT(*) AS count FROM broadcasts WHERE project_id=? AND deleted_at IS NULL GROUP BY state",
      )
      .all(projectId)) as { state: BroadcastState; count: number }[]) {
      counts[entry.state] = entry.count;
      counts.all += entry.count;
    }
    const items: Broadcast[] = [];
    let scanned = 0,
      exhausted = false;
    // Names and message text remain encrypted. Bound search work and continue by cursor.
    while (items.length < limit && scanned < 500 && !exhausted) {
      const values: (string | number)[] = [projectId];
      let sql =
        "SELECT * FROM broadcasts WHERE project_id=? AND deleted_at IS NULL";
      if (state) {
        sql += " AND state=?";
        values.push(state);
      }
      if (cursor) {
        sql += " AND (created_at<? OR (created_at=? AND id<?))";
        values.push(cursor.at, cursor.at, cursor.id);
      }
      const batch = Math.min(100, 500 - scanned);
      sql += " ORDER BY created_at DESC,id DESC LIMIT ?";
      values.push(batch);
      const rows = (await this.local.db.prepare(sql).all(...values)) as Row[];
      if (!rows.length) {
        exhausted = true;
        break;
      }
      let consumed = 0;
      for (const row of rows) {
        cursor = { at: row.created_at, id: row.id };
        scanned++;
        consumed++;
        const broadcast = await this.decode(row);
        if (!query || broadcast.name.toLocaleLowerCase("ru-RU").includes(query))
          items.push(broadcast);
        if (items.length === limit) break;
      }
      exhausted = consumed === rows.length && rows.length < batch;
    }
    return {
      items,
      counts,
      nextCursor:
        !exhausted && cursor
          ? Buffer.from(JSON.stringify(cursor)).toString("base64url")
          : null,
    };
  }
  private async parse(
    userId: string,
    projectId: string,
    input: unknown,
    previous?: Row,
    immediate = false,
  ) {
    const result = broadcastInputSchema.safeParse(input);
    if (!result.success)
      invalid("Проверьте название, текст, ботов и дату рассылки.");
    const data = result.data;
    if (previous?.scheduled_at != null && data.scheduledAt === null)
      await this.collaboration.permission(userId, projectId, "publish");
    if (data.scheduledAt !== null) {
      await this.collaboration.permission(userId, projectId, "publish");
      if ((!data.text.trim() && !data.attachment) || !data.botIds.length)
        invalid("Для планирования добавьте сообщение и выберите бота.");
      const parsed = parseTelegramText(data.text, data.textFormat);
      if (parsed.error) invalid(parsed.error);
      if (parsed.text.length > (data.attachment ? 1024 : 4096))
        invalid(
          data.attachment
            ? "Подпись к вложению — до 1024 символов."
            : "Сообщение — до 4096 символов.",
        );
      if (!immediate && data.scheduledAt <= Date.now())
        invalid("Выберите дату в будущем.");
    }
    const bots = new Set(
      (await this.local.listBots(projectId)).map((bot) => bot.id),
    );
    if (data.botIds.some((id) => !bots.has(id)))
      invalid("Выбранный бот недоступен в этом проекте.");
    if (data.attachment?.mediaId)
      await validateMediaReferences(
        this.local,
        { nodes: [{ attachment: data.attachment } as Flow["nodes"][number]] },
        projectId,
      );
    return data;
  }
  async createFromBlock(userId: string, projectId: string, input: unknown) {
    const parsed = broadcastFromBlockSchema.safeParse(input);
    if (!parsed.success) invalid("Не удалось определить исходный блок.");
    const { documentId, blockId, revision, requestId } = parsed.data;
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "edit");
      const existing = (await this.local.db
        .prepare(
          "SELECT * FROM broadcasts WHERE project_id=? AND id=? AND deleted_at IS NULL",
        )
        .get(projectId, requestId)) as Row | undefined;
      if (existing) {
        const item = await this.decode(existing);
        if (
          item.source?.documentId !== documentId ||
          item.source.blockId !== blockId ||
          item.source.revision !== revision
        )
          throw new CollaborationError(409, "Повторите создание рассылки.");
        return item;
      }
      const snapshot = await this.collaboration.snapshot(
        userId,
        projectId,
        documentId,
      );
      if (snapshot.revision !== revision)
        throw new CollaborationError(
          409,
          "Блок изменился. Дождитесь синхронизации и повторите.",
        );
      const block = snapshot.flow.nodes.find((node) => node.id === blockId);
      if (!block) throw new CollaborationError(404, "Блок не найден.");
      if (block.kind !== "message")
        invalid("Рассылку можно создать только из блока «Сообщение».");
      const data = await this.parse(userId, projectId, {
        name: block.title.trim() || "Рассылка из сообщения",
        text: block.text,
        textFormat: block.textFormat ?? "plain",
        attachment: block.attachment ?? null,
        buttons: block.buttons,
        botIds: [],
        scheduledAt: null,
      });
      const source = {
        documentId,
        blockId,
        revision,
        documentTitle: snapshot.flow.title,
        blockTitle: block.title,
      };
      const now = Date.now();
      await this.local.db
        .prepare(
          "INSERT INTO broadcasts(id,project_id,revision,state,created_at,updated_at,scheduled_at,payload,deleted_at) VALUES(?,?,1,'draft',?,?,NULL,?,NULL)",
        )
        .run(
          requestId,
          projectId,
          now,
          now,
          this.local.encode(
            {
              ...data,
              source,
              author: (await this.collaboration.account(userId)).name,
            },
            `broadcast:${projectId}:${requestId}`,
          ),
        );
      // Preserve the scenario separately: transition button targets must not drift with later edits.
      await this.local.db
        .prepare(
          "INSERT INTO broadcast_sources(broadcast_id,project_id,payload) VALUES(?,?,?)",
        )
        .run(
          requestId,
          projectId,
          this.local.encode(
            snapshot.flow,
            `broadcast-source:${projectId}:${requestId}`,
          ),
        );
      return this.decode(await this.row(projectId, requestId));
    });
  }
  async create(userId: string, projectId: string, input: unknown) {
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "edit");
      const data = await this.parse(userId, projectId, input);
      const id = randomUUID(),
        now = Date.now();
      const payload = this.local.encode(
        {
          ...data,
          author: (await this.collaboration.account(userId)).name,
        },
        `broadcast:${projectId}:${id}`,
      );
      await this.local.db
        .prepare(
          "INSERT INTO broadcasts(id,project_id,revision,state,created_at,updated_at,scheduled_at,payload,deleted_at) VALUES(?,?,1,?,?,?,?,?,NULL)",
        )
        .run(
          id,
          projectId,
          data.scheduledAt === null ? "draft" : "scheduled",
          now,
          now,
          data.scheduledAt,
          payload,
        );
      if (data.scheduledAt !== null) await this.arm(id);
      return this.decode(await this.row(projectId, id));
    });
  }
  async update(
    userId: string,
    projectId: string,
    id: string,
    revision: unknown,
    input: unknown,
  ) {
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "edit");
      const row = await this.row(projectId, id);
      this.checkRevision(row, revision);
      if (row.state === "processing" || row.state === "sent")
        throw new CollaborationError(
          409,
          "Эту рассылку уже нельзя редактировать.",
        );
      const previous = await this.decode(row);
      if (previous.delivery?.startedAt != null)
        throw new CollaborationError(
          409,
          "Отправка уже запускалась. Создайте новую рассылку.",
        );
      const candidate =
        input && typeof input === "object"
          ? (input as Record<string, unknown>)
          : {};
      const data = await this.parse(
        userId,
        projectId,
        {
          textFormat: previous.textFormat,
          attachment: previous.attachment,
          buttons: previous.buttons,
          ...candidate,
        },
        row,
      );
      if (
        previous.source &&
        ["text", "textFormat", "attachment", "buttons"].some(
          (key) =>
            JSON.stringify(data[key as keyof typeof data] ?? null) !==
            JSON.stringify(previous[key as keyof Broadcast] ?? null),
        )
      )
        invalid(
          "Содержимое этой рассылки сохранено из блока. Создайте новую рассылку из изменённого блока.",
        );
      const payload = this.local.encode(
        { ...data, source: previous.source, author: previous.author },
        `broadcast:${projectId}:${id}`,
      );
      const result = await this.local.db
        .prepare(
          "UPDATE broadcasts SET payload=?,state=?,scheduled_at=?,updated_at=?,revision=revision+1 WHERE project_id=? AND id=? AND revision=? AND deleted_at IS NULL",
        )
        .run(
          payload,
          data.scheduledAt === null ? "draft" : "scheduled",
          data.scheduledAt,
          Date.now(),
          projectId,
          id,
          row.revision,
        );
      if (!result.changes) this.conflict();
      await this.local.db
        .prepare("DELETE FROM broadcast_runs WHERE broadcast_id=?")
        .run(id);
      if (data.scheduledAt !== null) await this.arm(id);
      return this.decode(await this.row(projectId, id));
    });
  }
  async stop(userId: string, projectId: string, id: string, revision: unknown) {
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "publish");
      const row = await this.row(projectId, id);
      this.checkRevision(row, revision);
      if (!["draft", "scheduled", "processing"].includes(row.state))
        throw new CollaborationError(
          409,
          "Эту рассылку уже нельзя остановить.",
        );
      await this.local.db
        .prepare(
          "UPDATE broadcasts SET state='stopped',scheduled_at=NULL,updated_at=?,revision=revision+1 WHERE project_id=? AND id=? AND revision=?",
        )
        .run(Date.now(), projectId, id, row.revision);
      await this.local.db
        .prepare(
          "UPDATE jobs SET state='cancelled' WHERE state='pending' AND id IN (SELECT job_id FROM broadcast_deliveries WHERE broadcast_id=?)",
        )
        .run(id);
      return this.decode(await this.row(projectId, id));
    });
  }
  async remove(
    userId: string,
    projectId: string,
    id: string,
    revision: unknown,
  ) {
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "edit");
      const row = await this.row(projectId, id);
      this.checkRevision(row, revision);
      if (row.state === "processing")
        throw new CollaborationError(409, "Сначала остановите отправку.");
      await this.local.db
        .prepare(
          "UPDATE broadcasts SET deleted_at=?,revision=revision+1 WHERE project_id=? AND id=? AND revision=?",
        )
        .run(Date.now(), projectId, id, row.revision);
    });
  }
  private checkRevision(row: Row, revision: unknown) {
    if (
      !revisionSchema.safeParse(revision).success ||
      row.revision !== revision
    )
      this.conflict();
  }
  private async arm(id: string) {
    // Only explicit scheduling/start in the new sender arms a campaign. Legacy plans stay inert.
    await this.local.db
      .prepare("INSERT INTO broadcast_runs(broadcast_id,armed_at) VALUES(?,?)")
      .run(id, Date.now());
  }
  async start(
    userId: string,
    projectId: string,
    id: string,
    revision: unknown,
  ) {
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "publish");
      const row = await this.row(projectId, id);
      this.checkRevision(row, revision);
      const item = await this.decode(row);
      if (
        ["processing", "sent"].includes(row.state) ||
        item.delivery?.startedAt != null
      )
        throw new CollaborationError(
          409,
          "Отправка уже запускалась. Создайте новую рассылку.",
        );
      const now = Date.now();
      await this.parse(
        userId,
        projectId,
        {
          name: item.name,
          text: item.text,
          textFormat: item.textFormat,
          attachment: item.attachment,
          buttons: item.buttons,
          botIds: item.botIds,
          scheduledAt: now,
        },
        row,
        true,
      );
      await this.local.db
        .prepare(
          "UPDATE broadcasts SET state='scheduled',scheduled_at=?,updated_at=?,revision=revision+1 WHERE id=?",
        )
        .run(now, now, id);
      await this.local.db
        .prepare("DELETE FROM broadcast_runs WHERE broadcast_id=?")
        .run(id);
      await this.arm(id);
      return this.decode(await this.row(projectId, id));
    });
  }
  private conflict(): never {
    throw new CollaborationError(
      409,
      "Рассылка изменена в другой вкладке. Обновите список.",
    );
  }
}
export const getBroadcastRepository = () =>
  new BroadcastRepository(getCollaborationRepository());
