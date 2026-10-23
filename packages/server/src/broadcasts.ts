import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  broadcastInputSchema,
  broadcastStates,
  type Broadcast,
  type BroadcastList,
  type BroadcastState,
} from "@killer-sb/domain/broadcasts";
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
  private decode(row: Row): Broadcast {
    return {
      ...this.local.decode<
        Pick<Broadcast, "name" | "text" | "botIds" | "author">
      >(row.payload, `broadcast:${row.project_id}:${row.id}`),
      id: row.id,
      revision: row.revision,
      state: row.state,
      scheduledAt: row.scheduled_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      recipientCount: null,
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
        const broadcast = this.decode(row);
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
  ) {
    const result = broadcastInputSchema.safeParse(input);
    if (!result.success)
      invalid("Проверьте название, текст, ботов и дату рассылки.");
    const data = result.data;
    if (previous?.scheduled_at != null && data.scheduledAt === null)
      await this.collaboration.permission(userId, projectId, "publish");
    if (data.scheduledAt !== null) {
      await this.collaboration.permission(userId, projectId, "publish");
      if (!data.text.trim() || !data.botIds.length)
        invalid("Для планирования добавьте текст и выберите бота.");
      if (
        data.scheduledAt <= Date.now() &&
        data.scheduledAt !== previous?.scheduled_at
      )
        invalid("Выберите дату в будущем.");
    }
    const bots = new Set(
      (await this.local.listBots(projectId)).map((bot) => bot.id),
    );
    if (data.botIds.some((id) => !bots.has(id)))
      invalid("Выбранный бот недоступен в этом проекте.");
    return data;
  }
  async create(userId: string, projectId: string, input: unknown) {
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "edit");
      const data = await this.parse(userId, projectId, input);
      const id = randomUUID(),
        now = Date.now();
      const payload = this.local.encode(
        {
          name: data.name,
          text: data.text,
          botIds: data.botIds,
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
      const data = await this.parse(userId, projectId, input, row);
      const payload = this.local.encode(
        { ...data, author: this.decode(row).author },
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
      return this.decode(await this.row(projectId, id));
    });
  }
  async stop(userId: string, projectId: string, id: string, revision: unknown) {
    return this.local.transaction(async () => {
      await this.collaboration.permission(userId, projectId, "publish");
      const row = await this.row(projectId, id);
      this.checkRevision(row, revision);
      if (row.state !== "draft" && row.state !== "scheduled")
        throw new CollaborationError(
          409,
          "Остановить можно черновик или запланированную рассылку.",
        );
      await this.local.db
        .prepare(
          "UPDATE broadcasts SET state='stopped',scheduled_at=NULL,updated_at=?,revision=revision+1 WHERE project_id=? AND id=? AND revision=?",
        )
        .run(Date.now(), projectId, id, row.revision);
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
  private conflict(): never {
    throw new CollaborationError(
      409,
      "Рассылка изменена в другой вкладке. Обновите список.",
    );
  }
}
export const getBroadcastRepository = () =>
  new BroadcastRepository(getCollaborationRepository());
