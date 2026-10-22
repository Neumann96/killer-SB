import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { Transform, Writable, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import os from "node:os";
import {
  mediaKinds,
  mediaMaxBytes,
  type Attachment,
  type Flow,
  type MediaKind,
} from "@killer-sb/domain";
import { getRepository, type LocalRepository } from "./index";

export class MediaError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
type MediaPayload = { name: string; mimeType: string; iv: string; tag: string };
export type StoredMedia = MediaPayload & {
  id: string;
  projectId: string;
  size: number;
  kind: MediaKind;
};
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function safeId(id: string) {
  if (!uuidPattern.test(id)) throw new MediaError(404, "Вложение не найдено.");
  return id;
}
function cleanName(name: string) {
  return (
    name
      .replaceAll("\\", "/")
      .split("/")
      .at(-1)!
      .replace(/[\x00-\x1f\x7f]/g, "")
      .trim()
      .slice(0, 180) || "file"
  );
}
function contentType(kind: MediaKind, name: string, head: Buffer) {
  if (kind === "file") return "application/octet-stream";
  const ftyp = head.length >= 12 && head.toString("ascii", 4, 8) === "ftyp";
  if (kind === "image") {
    if (
      head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      return "image/png";
    if (head[0] === 255 && head[1] === 216 && head[2] === 255)
      return "image/jpeg";
    if (
      head.toString("ascii", 0, 4) === "RIFF" &&
      head.toString("ascii", 8, 12) === "WEBP"
    )
      return "image/webp";
    throw new MediaError(
      422,
      "Выберите фото в формате JPG, PNG или WebP. Другой формат можно прикрепить как файл.",
    );
  }
  if (kind === "video") {
    if (ftyp && head.toString("ascii", 8, 12) !== "qt  ") return "video/mp4";
    throw new MediaError(
      422,
      "Для видео нужен MP4. Другой формат можно прикрепить как файл.",
    );
  }
  if (
    head.toString("ascii", 0, 3) === "ID3" ||
    (head[0] === 255 && (head[1] & 0xe0) === 0xe0)
  )
    return "audio/mpeg";
  if (ftyp && /\.m4a$/i.test(name)) return "audio/mp4";
  throw new MediaError(
    422,
    "Для аудио нужен MP3 или M4A. Другой формат можно прикрепить как файл.",
  );
}

export async function mediaMetadata(
  repo: LocalRepository,
  id: string,
  projectId?: string | null,
): Promise<StoredMedia> {
  safeId(id);
  const row = (await repo.db
    .prepare("SELECT * FROM media_assets WHERE id=? AND state='ready'")
    .get(id)) as
    { project_id: string; size: number; payload: string } | undefined;
  if (!row || (projectId !== undefined && row.project_id !== projectId))
    throw new MediaError(404, "Вложение не найдено в этом проекте.");
  return {
    id,
    projectId: row.project_id,
    size: row.size,
    ...repo.decode<MediaPayload & { kind: MediaKind }>(
      row.payload,
      `media:${id}:${row.project_id}`,
    ),
  };
}
export async function validateMediaReferences(
  repo: LocalRepository,
  flow: Pick<Flow, "nodes">,
  projectId: string | null,
) {
  const cache = new Map<string, StoredMedia>();
  for (const node of flow.nodes) {
    const attachment = node.attachment,
      id = attachment?.mediaId;
    if (!id || !attachment) continue;
    const media = cache.get(id) ?? (await mediaMetadata(repo, id, projectId));
    cache.set(id, media);
    if (media.kind !== attachment.kind || attachment.url !== `/api/media/${id}`)
      throw new MediaError(
        422,
        "Тип вложения не совпадает с загруженным файлом.",
      );
  }
}

export class MediaStore {
  readonly directory: string;
  constructor(
    readonly repo: LocalRepository,
    directory?: string,
    private limits = {
      project: Number(
        process.env.FLOWBOT_MEDIA_PROJECT_LIMIT_BYTES ?? 512 * 1024 * 1024,
      ),
      total: Number(
        process.env.FLOWBOT_MEDIA_TOTAL_LIMIT_BYTES ?? 2 * 1024 * 1024 * 1024,
      ),
    },
  ) {
    if (
      ![limits.project, limits.total].every(
        (value) => Number.isSafeInteger(value) && value > 0,
      )
    )
      throw new MediaError(500, "Неверная настройка лимита файлов.");
    const home =
      process.env.FLOWBOT_HOME ??
      path.join(
        process.env.LOCALAPPDATA ?? path.join(os.tmpdir(), "flowbot-local"),
        "flowbot",
      );
    this.directory = directory ?? path.join(home, "data/media");
  }
  private key() {
    return Buffer.from(this.repo.privateLookup("media-content-key:v1"), "hex");
  }
  private file(id: string, temporary = false) {
    return path.join(
      /* turbopackIgnore: true */
      this.directory,
      temporary ? "staging" : "objects",
      `${safeId(id)}.${temporary ? "part" : "enc"}`,
    );
  }
  async save(
    input: { projectId: string; kind: MediaKind; name: string; size: number },
    source: Readable,
    signal?: AbortSignal,
    authorize: () => Promise<void> = async () => {},
  ): Promise<Attachment> {
    if (
      !mediaKinds.includes(input.kind) ||
      !Number.isSafeInteger(input.size) ||
      input.size <= 0
    )
      throw new MediaError(422, "Выберите непустой файл.");
    if (input.size > mediaMaxBytes[input.kind])
      throw new MediaError(
        413,
        `Максимальный размер ${input.kind === "image" ? "фото — 10" : "файла — 50"} МБ.`,
      );
    await this.cleanupInterrupted();
    const id = randomUUID(),
      name = cleanName(input.name),
      aad = `media:${id}:${input.projectId}`;
    await this.repo.transaction(async () => {
      const project = Number(
        (
          await this.repo.db
            .prepare(
              "SELECT coalesce(sum(size),0) AS bytes FROM media_assets WHERE project_id=?",
            )
            .get(input.projectId)
        ).bytes,
      );
      const total = Number(
        (
          await this.repo.db
            .prepare("SELECT coalesce(sum(size),0) AS bytes FROM media_assets")
            .get()
        ).bytes,
      );
      if (
        project + input.size > this.limits.project ||
        total + input.size > this.limits.total
      )
        throw new MediaError(413, "Лимит хранения вложений исчерпан.");
      await this.repo.db
        .prepare("INSERT INTO media_assets VALUES(?,?,?,?,?,?)")
        .run(
          id,
          input.projectId,
          input.size,
          "uploading",
          Date.now(),
          this.repo.encode({ name }, aad),
        );
    });
    const partial = this.file(id, true),
      destination = this.file(id);
    try {
      await mkdir(path.dirname(partial), { recursive: true, mode: 0o700 });
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", this.key(), iv);
      cipher.setAAD(Buffer.from(aad));
      let bytes = 0,
        head = Buffer.alloc(0);
      const count = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > input.size)
            return callback(
              new MediaError(413, "Файл превышает заявленный размер."),
            );
          if (head.length < 64)
            head = Buffer.concat([head, chunk.subarray(0, 64 - head.length)]);
          callback(null, chunk);
        },
      });
      await pipeline(
        source,
        count,
        cipher,
        createWriteStream(partial, { flags: "wx", mode: 0o600 }),
        { signal },
      );
      if (bytes !== input.size)
        throw new MediaError(
          422,
          "Файл загрузился не полностью. Повторите загрузку.",
        );
      const mimeType = contentType(input.kind, name, head);
      await rename(partial, destination);
      const payload = {
        name,
        mimeType,
        kind: input.kind,
        iv: iv.toString("base64"),
        tag: cipher.getAuthTag().toString("base64"),
      };
      await this.repo.transaction(async () => {
        await authorize();
        const result = await this.repo.db
          .prepare("UPDATE media_assets SET state='ready',payload=? WHERE id=?")
          .run(this.repo.encode(payload, aad), id);
        if (!result.changes)
          throw new MediaError(409, "Загрузка отменена. Повторите попытку.");
      });
      return {
        kind: input.kind,
        mediaId: id,
        url: `/api/media/${id}`,
        name,
        size: bytes,
        mimeType,
      };
    } catch (error) {
      await Promise.all([
        rm(partial, { force: true }),
        rm(destination, { force: true }),
      ]);
      await this.repo.db.prepare("DELETE FROM media_assets WHERE id=?").run(id);
      throw error;
    }
  }
  private decipher(media: StoredMedia) {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key(),
      Buffer.from(media.iv, "base64"),
    );
    decipher.setAAD(Buffer.from(`media:${media.id}:${media.projectId}`));
    decipher.setAuthTag(Buffer.from(media.tag, "base64"));
    return decipher;
  }
  async open(
    media: StoredMedia,
    start = 0,
    end = media.size - 1,
    signal?: AbortSignal,
  ) {
    const filename = this.file(media.id);
    try {
      if ((await stat(filename)).size !== media.size) throw new Error("size");
      // Authenticate before exposing plaintext. Both passes stream with bounded memory;
      // immutable encrypted objects are never made public or written as plaintext to disk.
      await pipeline(
        createReadStream(filename),
        this.decipher(media),
        new Writable({
          write(_chunk, _encoding, callback) {
            callback();
          },
        }),
        { signal },
      );
    } catch {
      throw new MediaError(
        422,
        "Вложение недоступно или повреждено. Загрузите файл заново.",
      );
    }
    const decrypt = () => this.decipher(media);
    async function* read() {
      const encrypted = createReadStream(filename),
        source = decrypt();
      encrypted.on("error", (error) => source.destroy(error));
      encrypted.pipe(source);
      let offset = 0;
      try {
        for await (const raw of source) {
          const chunk = raw as Buffer,
            next = offset + chunk.length;
          if (next > start && offset <= end)
            yield chunk.subarray(
              Math.max(0, start - offset),
              Math.min(chunk.length, end + 1 - offset),
            );
          offset = next;
          if (offset > end) break;
        }
      } finally {
        source.destroy();
        encrypted.destroy();
      }
    }
    return read();
  }
  async telegramFile(mediaId: string, botId: string, kind: MediaKind) {
    const row = await this.repo.db
      .prepare(
        "SELECT payload FROM media_telegram_files WHERE media_id=? AND bot_id=? AND kind=?",
      )
      .get(mediaId, botId, kind);
    return row
      ? this.repo.decode<string>(
          row.payload,
          `media-telegram:${mediaId}:${botId}:${kind}`,
        )
      : null;
  }
  async rememberTelegramFile(
    mediaId: string,
    botId: string,
    kind: MediaKind,
    fileId: string,
  ) {
    await this.repo.db
      .prepare(
        "INSERT INTO media_telegram_files VALUES(?,?,?,?) ON CONFLICT(media_id,bot_id,kind) DO UPDATE SET payload=excluded.payload",
      )
      .run(
        mediaId,
        botId,
        kind,
        this.repo.encode(fileId, `media-telegram:${mediaId}:${botId}:${kind}`),
      );
  }
  async discard(id: string) {
    await this.repo.db
      .prepare("DELETE FROM media_telegram_files WHERE media_id=?")
      .run(safeId(id));
    await this.repo.db.prepare("DELETE FROM media_assets WHERE id=?").run(id);
    await Promise.all([
      rm(this.file(id), { force: true }),
      rm(this.file(id, true), { force: true }),
    ]);
  }
  async cleanupInterrupted() {
    const deadline = Date.now() - 15 * 60000;
    const rows = (await this.repo.db
      .prepare(
        "SELECT id FROM media_assets WHERE state='uploading' AND created_at<?",
      )
      .all(deadline)) as { id: string }[];
    for (const { id } of rows) {
      safeId(id);
      const removed = await this.repo.db
        .prepare(
          "DELETE FROM media_assets WHERE id=? AND state='uploading' AND created_at<?",
        )
        .run(id, deadline);
      if (removed.changes)
        await Promise.all([
          rm(this.file(id), { force: true }),
          rm(this.file(id, true), { force: true }),
        ]);
    }
  }
}

let store: MediaStore | undefined;
export function getMediaStore() {
  return (store ??= new MediaStore(getRepository()));
}
