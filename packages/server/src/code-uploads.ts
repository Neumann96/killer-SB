import { Readable } from "node:stream";
import { CodeError, type CodeValue as V } from "@killer-sb/domain/code";
import { LocalRepository } from "./index";
import { MediaStore, mediaMetadata } from "./media";
import type { TelegramUpload } from "./telegram";
import { downloadCodeImage } from "./safe-download";
export async function prepareCodeUploads(
  repo: LocalRepository,
  botId: string,
  method: string,
  params: Record<string, V>,
  store?: MediaStore,
) {
  const files: Record<string, TelegramUpload> = {};
  const bot = await repo.bot(botId);
  const fileKeys = new Set([
    "media",
    "photo",
    "video",
    "audio",
    "document",
    "voice",
    "animation",
    "video_note",
    "thumbnail",
    "cover",
    "sticker",
    "png_sticker",
    "tgs_sticker",
    "webm_sticker",
    "certificate",
    "background",
  ]);
  const scan = async (value: V, key: string): Promise<V> => {
    if (
      typeof value === "string" &&
      value.startsWith("media:") &&
      fileKeys.has(key)
    ) {
      if (Object.keys(files).length >= 10)
        throw new CodeError("Не более 10 файлов в запросе Telegram");
      const media = await mediaMetadata(
          repo,
          value.slice(6),
          bot?.project_id ?? null,
        ),
        name = `file_${Object.keys(files).length}`;
      store ??= new MediaStore(repo);
      files[name] = {
        name: media.name,
        mimeType: media.mimeType,
        size: media.size,
        body: await store.open(media),
      };
      return `attach://${name}`;
    }
    if (Array.isArray(value)) {
      const result: V[] = [];
      for (const item of value) result.push(await scan(item, key));
      return result;
    }
    if (value && typeof value === "object") {
      const out: Record<string, V> = {};
      for (const [k, v] of Object.entries(value)) out[k] = await scan(v, k);
      return out;
    }
    return value;
  };
  const result: Record<string, V> = {};
  for (const [key, value] of Object.entries(params))
    result[key] = await scan(value, key);
  if (
    method === "setChatPhoto" &&
    typeof result.photo === "string" &&
    !result.photo.startsWith("attach://")
  ) {
    const data = await downloadCodeImage(result.photo);
    files.photo = {
      name: "chat-photo.jpg",
      mimeType: data[0] === 255 ? "image/jpeg" : "image/png",
      size: data.length,
      body: Readable.from(data),
    };
    delete result.photo;
  }
  return { params: result, files };
}
