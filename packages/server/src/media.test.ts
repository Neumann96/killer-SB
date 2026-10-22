import { afterEach, expect, it } from "vitest";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  demoFlow,
  mediaMaxBytes,
  validateFlow,
  type MediaKind,
} from "@killer-sb/domain";
import { LocalRepository } from "./index";
import { MediaStore, mediaMetadata, validateMediaReferences } from "./media";
import { LocalEngine } from "./engine";
import { TelegramClient } from "./telegram";
import { testDatabase, cleanTestDatabases } from "./test-database";

const repos: LocalRepository[] = [],
  directories: string[] = [];
afterEach(async () => {
  for (const repo of repos.splice(0)) await repo.db.close();
  await cleanTestDatabases();
  for (const directory of directories.splice(0)) {
    if (!path.basename(directory).startsWith("flowbot-media-test-"))
      throw new Error("Unsafe cleanup path");
    await rm(directory, { recursive: true, force: true });
  }
});
async function setup(limits?: { project: number; total: number }) {
  const repo = new LocalRepository(await testDatabase(), randomBytes(32));
  repos.push(repo);
  const directory = await mkdtemp(
    path.join(os.tmpdir(), "flowbot-media-test-"),
  );
  directories.push(directory);
  return { repo, directory, store: new MediaStore(repo, directory, limits) };
}
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF5sAAAAASUVORK5CYII=",
  "base64",
);
const bytes = async (source: AsyncIterable<Uint8Array>) => {
  const result: Buffer[] = [];
  for await (const chunk of source) result.push(Buffer.from(chunk));
  return Buffer.concat(result);
};
const save = (
  store: MediaStore,
  data: Buffer = png,
  kind: MediaKind = "image",
  projectId = "project-a",
  name = "Снимок.png",
) =>
  store.save(
    { projectId, kind, name, size: data.length },
    Readable.from([data]),
  );

it("stores authenticated ciphertext and preserves names, media references and private range reads", async () => {
  const { repo, directory, store } = await setup();
  const attachment = await save(store);
  const metadata = await mediaMetadata(repo, attachment.mediaId!, "project-a");
  expect(metadata.name).toBe("Снимок.png");
  expect(attachment.mimeType).toBe("image/png");
  const raw = await readFile(
    path.join(directory, "objects", `${metadata.id}.enc`),
  );
  expect(raw.equals(png)).toBe(false);
  expect(
    JSON.stringify(await repo.db.prepare("SELECT * FROM media_assets").all()),
  ).not.toContain("Снимок");
  expect(await bytes(await store.open(metadata))).toEqual(png);
  expect(await bytes(await store.open(metadata, 7, 23))).toEqual(
    png.subarray(7, 24),
  );
  await expect(mediaMetadata(repo, metadata.id, "project-b")).rejects.toThrow(
    "проекте",
  );
  await expect(mediaMetadata(repo, "../../private")).rejects.toThrow("найдено");
  raw[raw.length - 1] ^= 1;
  await writeFile(path.join(directory, "objects", `${metadata.id}.enc`), raw);
  await expect(store.open(metadata)).rejects.toThrow("повреждено");
});

it("rejects oversized, forged, incomplete and cancelled files and releases failed upload reservations", async () => {
  const { repo, directory, store } = await setup();
  await expect(
    store.save(
      {
        projectId: "p",
        kind: "image",
        name: "large.png",
        size: mediaMaxBytes.image + 1,
      },
      Readable.from([png]),
    ),
  ).rejects.toThrow("10");
  await expect(
    save(store, Buffer.from("<svg><script>test</script></svg>")),
  ).rejects.toThrow("JPG");
  await expect(
    store.save(
      { projectId: "p", kind: "file", name: "short.txt", size: 100 },
      Readable.from([Buffer.from("short")]),
    ),
  ).rejects.toThrow("полностью");
  await expect(
    store.save(
      { projectId: "p", kind: "file", name: "long.txt", size: 2 },
      Readable.from([Buffer.from("long")]),
    ),
  ).rejects.toThrow("размер");
  await expect(
    store.save(
      { projectId: "p", kind: "image", name: "photo.png", size: png.length },
      Readable.from([png]),
      AbortSignal.abort(),
    ),
  ).rejects.toThrow();
  await expect(
    store.save(
      { projectId: "p", kind: "image", name: "photo.png", size: png.length },
      Readable.from([png]),
      undefined,
      async () => {
        throw new Error("Access revoked");
      },
    ),
  ).rejects.toThrow("revoked");
  expect(
    (await repo.db.prepare("SELECT count(*) AS count FROM media_assets").get())
      .count,
  ).toBe(0);
  expect(await readdir(path.join(directory, "staging"))).toEqual([]);
  expect(await readdir(path.join(directory, "objects"))).toEqual([]);
});

it("reserves project and global storage atomically for simultaneous uploads", async () => {
  const { repo, store } = await setup({
    project: png.length,
    total: png.length,
  });
  const results = await Promise.allSettled([save(store), save(store)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    (await repo.db.prepare("SELECT count(*) AS count FROM media_assets").get())
      .count,
  ).toBe(1);
  await expect(save(store, png, "image", "different-project")).rejects.toThrow(
    "Лимит",
  );
});

it("accepts all four attachment types and binds publications to their project and stored type", async () => {
  const { repo, store } = await setup();
  const fixtures: [MediaKind, Buffer, string][] = [
    ["image", png, "photo.png"],
    [
      "video",
      Buffer.concat([
        Buffer.from([0, 0, 0, 24]),
        Buffer.from("ftypisom0000isommp42"),
      ]),
      "video.mp4",
    ],
    ["audio", Buffer.from("ID3-audio-fixture"), "audio.mp3"],
    ["file", Buffer.from("test document"), "file.txt"],
  ];
  for (const [kind, data, name] of fixtures) {
    const attachment = await save(store, data, kind, "p", name);
    const flow = structuredClone(demoFlow);
    flow.nodes[1].attachment = attachment;
    expect(validateFlow(flow)).toEqual([]);
    await expect(
      validateMediaReferences(repo, flow, "p"),
    ).resolves.toBeUndefined();
    await expect(
      validateMediaReferences(repo, flow, "foreign"),
    ).rejects.toThrow("проекте");
    flow.nodes[2].attachment = {
      ...attachment,
      kind: kind === "file" ? "image" : "file",
    };
    await expect(validateMediaReferences(repo, flow, "p")).rejects.toThrow(
      "Тип",
    );
    const metadata = await mediaMetadata(repo, attachment.mediaId!, "p");
    expect(await bytes(await store.open(metadata))).toEqual(data);
  }
});

it("uploads to Telegram with caption/keyboard once and reuses the bot-scoped file_id afterwards", async () => {
  const { repo, store } = await setup();
  const attachment = await save(store),
    flow = structuredClone(demoFlow);
  flow.nodes[1].attachment = attachment;
  flow.nodes[1].textFormat = "html";
  flow.nodes[1].text = "<b>Привет, {first_name}!</b>";
  flow.nodes[1].buttons[0].style = "success";
  flow.nodes[1].buttons[1].style = "primary";
  await repo.saveBot(
    "42",
    "Test",
    "test_bot",
    "123456789:NOT_A_REAL_TEST_TOKEN_000000000000",
    "project-a",
  );
  await repo.activate("42", flow);
  const calls: { type: string; body: any }[] = [];
  const transport: typeof fetch = async (_input, init) => {
    const type = new Headers(init?.headers).get("content-type")!;
    if (type.startsWith("multipart/")) {
      const body = await bytes(
        init!.body as unknown as AsyncIterable<Uint8Array>,
      );
      expect(Number(new Headers(init!.headers).get("content-length"))).toBe(
        body.length,
      );
      expect(body.includes(png)).toBe(true);
      const form = await new Response(body, {
        headers: { "Content-Type": type },
      }).formData();
      expect(form.get("caption")).toContain("Алексей");
      expect(form.get("parse_mode")).toBe("HTML");
      expect(
        JSON.parse(String(form.get("reply_markup"))).inline_keyboard,
      ).toHaveLength(2);
      expect(
        JSON.parse(String(form.get("reply_markup"))).inline_keyboard[0][0]
          .style,
      ).toBe("success");
      expect(
        JSON.parse(String(form.get("reply_markup"))).inline_keyboard[1][0]
          .style,
      ).toBe("primary");
      expect((form.get("photo") as File).name).toBe("Снимок.png");
      calls.push({ type, body: null });
    } else calls.push({ type, body: JSON.parse(String(init!.body)) });
    return Response.json({
      ok: true,
      result: { message_id: 1, photo: [{ file_id: "telegram-file-id" }] },
    });
  };
  const engine = new LocalEngine(
    repo,
    () => new TelegramClient("123456789:TEST_ONLY", transport),
    store,
  );
  const start = (update_id: number) => ({
    update_id,
    message: {
      message_id: update_id,
      date: Math.floor(Date.now() / 1000),
      text: "/start",
      chat: { id: 123, type: "private" },
      from: { id: 123, first_name: "Алексей" },
    },
  });
  const clock = Date.now() + 100000;
  await engine.ingest("42", start(1));
  await engine.drainOne(clock);
  await engine.drainOne(clock + 2000);
  await engine.ingest("42", start(2));
  await engine.drainOne(clock + 4000);
  await engine.drainOne(clock + 6000);
  expect(calls).toHaveLength(2);
  expect(calls[0].type).toContain("multipart/form-data");
  expect(calls[1].body.photo).toBe("telegram-file-id");
  expect(calls[1].body.reply_markup.inline_keyboard[0][0].style).toBe(
    "success",
  );
  expect(calls[1].body.reply_markup.inline_keyboard[1][0].style).toBe(
    "primary",
  );
  expect(
    await store.telegramFile(attachment.mediaId!, "other-bot", "image"),
  ).toBeNull();
});
