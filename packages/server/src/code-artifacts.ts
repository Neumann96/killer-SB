import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import bwip from "bwip-js/node";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import {
  QRCodeReader,
  MultiFormatOneDReader,
  BinaryBitmap,
  HybridBinarizer,
  RGBLuminanceSource,
  DecodeHintType,
} from "@zxing/library";
import {
  CodeError,
  codeString as str,
  type CodeValue as V,
} from "@killer-sb/domain/code";
import { MediaStore, mediaMetadata } from "./media";
import { LocalRepository } from "./index";
import { downloadCodeImage } from "./safe-download";
export const codeArtifactFunctions = [
  "qrcode_generate",
  "barcode_generate",
  "recognize_code",
];
export async function generatedCodeFile(repo: LocalRepository, token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const row = await repo.db
    .prepare("SELECT project_id,media_id FROM code_artifacts WHERE token_key=?")
    .get(repo.privateLookup(`artifact-token:${token}`));
  return row ? mediaMetadata(repo, row.media_id, row.project_id) : null;
}
export async function recognizeCodeImage(buffer: Buffer): Promise<string> {
  try {
    let image: { width: number; height: number; data: Uint8Array };
    if (
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      if (
        buffer.length < 24 ||
        buffer.readUInt32BE(16) * buffer.readUInt32BE(20) > 2000000
      )
        return "Error image reading";
      image = PNG.sync.read(buffer, { checkCRC: true });
    } else if (buffer[0] === 255 && buffer[1] === 216)
      image = jpeg.decode(buffer, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: 2,
        maxMemoryUsageInMB: 32,
      });
    else return "Error image reading";
    const pixels = new Uint8ClampedArray(image.width * image.height);
    for (let i = 0; i < pixels.length; i++)
      pixels[i] =
        (image.data[i * 4] +
          image.data[i * 4 + 1] * 2 +
          image.data[i * 4 + 2]) /
        4;
    const hints = new Map([[DecodeHintType.TRY_HARDER, true]]);
    for (const rotated of [false, true]) {
      const width = rotated ? image.height : image.width,
        height = rotated ? image.width : image.height;
      const data = rotated ? new Uint8ClampedArray(pixels.length) : pixels;
      if (rotated)
        for (let y = 0; y < image.height; y++)
          for (let x = 0; x < image.width; x++)
            data[x * image.height + image.height - 1 - y] =
              pixels[y * image.width + x];
      for (const reader of [
        new QRCodeReader(),
        new MultiFormatOneDReader(hints),
      ])
        try {
          return reader
            .decode(
              new BinaryBitmap(
                new HybridBinarizer(
                  new RGBLuminanceSource(data, width, height),
                ),
              ),
              hints,
            )
            .getText();
        } catch {}
    }
    return "code not recognized";
  } catch {
    return "Error image reading";
  }
}
export async function codeArtifactEffect(
  repo: LocalRepository,
  botId: string,
  name: string,
  args: V[],
  store = new MediaStore(repo),
): Promise<V> {
  if (name === "recognize_code") {
    if (args.length !== 1)
      throw new CodeError("recognize_code: ссылка на PNG или JPEG");
    let buffer: Buffer;
    try {
      const url = new URL(str(args[0]));
      const app = process.env.APP_URL ? new URL(process.env.APP_URL) : null;
      const token =
        app &&
        url.origin === app.origin &&
        /^\/f\/[A-Za-z0-9_-]{32}$/.test(url.pathname)
          ? url.pathname.split("/").at(-1)
          : null;
      const media = token ? await generatedCodeFile(repo, token) : null;
      if (media) {
        const chunks: Buffer[] = [];
        for await (const chunk of await store.open(media))
          chunks.push(Buffer.from(chunk));
        buffer = Buffer.concat(chunks);
      } else buffer = await downloadCodeImage(url.href);
    } catch {
      return "Error image reading";
    }
    return recognizeCodeImage(buffer);
  }
  const text = str(args[0]);
  if (
    !text ||
    Buffer.byteLength(text) > 3000 ||
    args.length > (name === "qrcode_generate" ? 1 : 3)
  )
    throw new CodeError("Укажите текст кода до 3000 байт");
  const project = (await repo.bot(botId))?.project_id;
  if (!project)
    throw new CodeError("Для генерации изображения нужен бот в проекте");
  const cacheKey = repo.privateLookup(
    `artifact:${project}:${name}:${JSON.stringify(args)}`,
  );
  const existing = await repo.db
    .prepare("SELECT payload FROM code_artifacts WHERE cache_key=?")
    .get(cacheKey);
  if (existing)
    return repo.decode<{ url: string }>(
      existing.payload,
      `artifact:${cacheKey}`,
    ).url;
  const origin = process.env.APP_URL;
  if (!origin)
    throw new CodeError("Не настроен APP_URL для ссылки на изображение");
  const types: Record<string, string> = {
    code39: "code39",
    code128: "code128",
    ean: "ean13",
    ean13: "ean13",
    ea13: "ean13",
    ean8: "ean8",
    gs1: "gs1-128",
    gtin: "itf14",
    isbn: "isbn",
    isbn10: "isbn",
    isbn13: "isbn",
    issn: "issn",
    jan: "ean13",
    pzn: "pzn",
    upc: "upca",
    upca: "upca",
  };
  const bcid =
    name === "qrcode_generate"
      ? "qrcode"
      : types[str(args[1] ?? "ean13").toLowerCase()];
  if (!bcid) throw new CodeError("Неизвестный класс штрихкода");
  if (name === "barcode_generate" && text.length > 128)
    throw new CodeError("Штрихкод: не более 128 символов");
  let png: Buffer;
  try {
    png = await bwip.toBuffer({
      bcid,
      text,
      scale: 3,
      padding: 12,
      backgroundcolor: "FFFFFF",
      ...(name === "qrcode_generate"
        ? {}
        : { height: 12, includetext: args[2] == null }),
    });
  } catch {
    throw new CodeError("Текст не соответствует выбранному типу кода");
  }
  const media = await store.save(
    { projectId: project, kind: "image", name: "code.png", size: png.length },
    Readable.from(png),
  );
  const token = randomBytes(24).toString("base64url"),
    url = new URL(`/f/${token}`, origin).href;
  await repo.db
    .prepare("INSERT OR IGNORE INTO code_artifacts VALUES(?,?,?,?,?)")
    .run(
      cacheKey,
      repo.privateLookup(`artifact-token:${token}`),
      project,
      media.mediaId,
      repo.encode({ url }, `artifact:${cacheKey}`),
    );
  const saved = await repo.db
    .prepare("SELECT payload FROM code_artifacts WHERE cache_key=?")
    .get(cacheKey);
  return repo.decode<{ url: string }>(saved.payload, `artifact:${cacheKey}`)
    .url;
}
