import { afterEach, describe, it, expect, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { LocalRepository } from "./index";
import { MediaStore } from "./media";
import {
  codeArtifactEffect,
  generatedCodeFile,
  recognizeCodeImage,
} from "./code-artifacts";
import { isPublicAddress, downloadCodeImage } from "./safe-download";
import { TelegramClient } from "./telegram";
import { prepareCodeUploads } from "./code-uploads";
import { testDatabase, cleanTestDatabases } from "./test-database";
const repos: LocalRepository[] = [],
  roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const r of repos.splice(0)) await r.db.close();
  await cleanTestDatabases();
  for (const dir of roots.splice(0)) {
    if (!path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep))
      throw Error("Unsafe test path");
    await rm(dir, { recursive: true, force: true });
  }
});
describe("Code images and file transport", () => {
  it("generates and decodes Cyrillic QR codes, reusing the same private artifact", async () => {
    vi.stubEnv("APP_URL", "http://127.0.0.1:3001");
    const repo = new LocalRepository(await testDatabase(), randomBytes(32));
    repos.push(repo);
    await repo.saveBot("42", "Test", "test", "FAKE_ONLY", "project-artifact");
    const root = await mkdtemp(
      path.join(os.tmpdir(), "flowbot-code-artifact-"),
    );
    roots.push(root);
    const store = new MediaStore(repo, root);
    const text = "Привет, мир! https://example.org/",
      url = String(
        await codeArtifactEffect(repo, "42", "qrcode_generate", [text], store),
      );
    expect(
      await codeArtifactEffect(repo, "42", "qrcode_generate", [text], store),
    ).toBe(url);
    const media = await generatedCodeFile(repo, url.split("/").at(-1)!);
    expect(media?.kind).toBe("image");
    const chunks: Buffer[] = [];
    for await (const c of await store.open(media!)) chunks.push(c);
    const image = Buffer.concat(chunks);
    expect(await recognizeCodeImage(image)).toBe(text);
    expect(
      await codeArtifactEffect(repo, "42", "recognize_code", [url], store),
    ).toBe(text);
    const row = await repo.db
      .prepare("SELECT payload FROM code_artifacts")
      .get();
    expect(row.payload).not.toContain(text);
    expect(row.payload).not.toContain(url);
    const upload = await prepareCodeUploads(
      repo,
      "42",
      "sendMediaGroup",
      {
        chat_id: 123,
        media: [
          { type: "photo", media: `media:${media!.id}` },
          { type: "photo", media: `media:${media!.id}` },
        ],
      },
      store,
    );
    expect(Object.keys(upload.files)).toEqual(["file_0", "file_1"]);
    expect(upload.params.media).toEqual([
      { type: "photo", media: "attach://file_0" },
      { type: "photo", media: "attach://file_1" },
    ]);
    for (const file of Object.values(upload.files))
      for await (const _chunk of file.body) {
      }
    await repo.saveBot("43", "Other", "other", "FAKE_ONLY", "other-project");
    await expect(
      prepareCodeUploads(
        repo,
        "43",
        "sendPhoto",
        { chat_id: 123, photo: `media:${media!.id}` },
        store,
      ),
    ).rejects.toThrow();
  });
  it("keeps upload bytes exact across multiple multipart files", async () => {
    const client = new TelegramClient("FAKE_ONLY", async (_url, init) => {
      const chunks: Buffer[] = [];
      for await (const c of init!.body as unknown as AsyncIterable<Buffer>)
        chunks.push(Buffer.from(c));
      const bytes = Buffer.concat(chunks);
      const headers = new Headers(init?.headers);
      expect(Number(headers.get("Content-Length"))).toBe(bytes.length);
      const request = new Request("https://example.invalid", {
        method: "POST",
        headers,
        body: bytes,
      });
      const form = await request.formData();
      expect(
        Buffer.from(await (form.get("file_0") as File).arrayBuffer()),
      ).toEqual(Buffer.from([0, 1, 255, 13, 10]));
      expect(
        Buffer.from(await (form.get("file_1") as File).arrayBuffer()),
      ).toEqual(Buffer.from("second"));
      expect(form.get("chat_id")).toBe("123");
      return new Response(JSON.stringify({ ok: true, result: true }));
    });
    expect(
      await client.uploadFiles(
        "sendMediaGroup",
        { chat_id: 123 },
        {
          file_0: {
            name: "one.png",
            mimeType: "image/png",
            size: 5,
            body: Readable.from(Buffer.from([0, 1, 255, 13, 10])),
          },
          file_1: {
            name: "two.png",
            mimeType: "image/png",
            size: 6,
            body: Readable.from(Buffer.from("second")),
          },
        },
      ),
    ).toBe(true);
  });
  it("blocks internal addresses and invalid image data", async () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.1",
      "169.254.169.254",
      "168.63.129.16",
      "192.168.1.1",
      "::1",
      "::ffff:127.0.0.1",
      "fc00::1",
      "100.100.100.200",
    ])
      expect(isPublicAddress(ip), ip).toBe(false);
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    await expect(downloadCodeImage("http://127.0.0.1/private")).rejects.toThrow(
      /публичном/,
    );
    expect(await recognizeCodeImage(Buffer.from("not an image"))).toBe(
      "Error image reading",
    );
  });
});
