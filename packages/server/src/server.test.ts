import { afterEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { createBlock, demoFlow, type DelayUnit } from "@killer-sb/domain";
import { LocalRepository, seal, unseal } from "./index";
import { LocalEngine } from "./engine";
import { inspectToken, TelegramClient, TelegramError } from "./telegram";
import { testDatabase, cleanTestDatabases } from "./test-database";
const TEST_TOKEN = "123456789:TEST_ONLY_NOT_A_REAL_TOKEN_0000000";
const open: LocalRepository[] = [];
async function setup(transport?: typeof fetch) {
  const repo = new LocalRepository(await testDatabase(), randomBytes(32));
  open.push(repo);
  await repo.saveBot("42", "Тестовый бот", "flowbot_test", TEST_TOKEN);
  await repo.activate("42", demoFlow);
  const sent: {
    method: string;
    body: any;
  }[] = [];
  const fake: typeof fetch = async (input, init) => {
    sent.push({
      method: String(input).split("/").at(-1)!,
      body: JSON.parse(String(init?.body)),
    });
    return new Response(
      JSON.stringify({ ok: true, result: { message_id: 1 } }),
    );
  };
  const engine = new LocalEngine(
    repo,
    () => new TelegramClient(TEST_TOKEN, transport ?? fake),
  );
  const key = repo.sessionKey("42", 123);
  return { repo, engine, sent, key, clock: Date.now() + 100000 };
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const repo of open.splice(0)) await repo.db.close();
  await cleanTestDatabases();
});
const start = (update_id = 1) => ({
  update_id,
  message: {
    message_id: 1,
    date: Math.floor(Date.now() / 1000),
    text: "/start",
    chat: { id: 123, type: "private" },
    from: { id: 123, first_name: "Алексей" },
  },
});
describe("token protection", () => {
  it("authenticates ciphertext, binds it to a bot and never stores the plaintext token", async () => {
    const key = randomBytes(32),
      value = seal(TEST_TOKEN, key, "bot:42");
    expect(value).not.toContain(TEST_TOKEN);
    expect(unseal(value, key, "bot:42")).toBe(TEST_TOKEN);
    expect(() => unseal(value, key, "bot:43")).toThrow();
    expect(() => unseal(value, randomBytes(32), "bot:42")).toThrow();
    const { repo } = await setup();
    expect((await repo.bot("42"))!.token).not.toContain(TEST_TOKEN);
    expect(JSON.stringify(await repo.listBots())).not.toContain(TEST_TOKEN);
  });
  it("validates a real API-shaped identity and inspects the webhook without switching it", async () => {
    const calls: string[] = [];
    const fake: typeof fetch = async (input) => {
      const method = String(input).split("/").at(-1)!;
      calls.push(method);
      return new Response(
        JSON.stringify({
          ok: true,
          result:
            method === "getMe"
              ? { id: 42, is_bot: true, first_name: "Бот", username: "test" }
              : { url: "https://existing.example/hook" },
        }),
      );
    };
    expect((await inspectToken(TEST_TOKEN, fake)).hasWebhook).toBe(true);
    expect(calls).toEqual(["getMe", "getWebhookInfo"]);
  });
  it("rejects invalid tokens locally and redacts errors from HTTP/network failures", async () => {
    let called = false;
    const fake: typeof fetch = async () => {
      called = true;
      throw new Error(TEST_TOKEN);
    };
    await expect(inspectToken("wrong", fake)).rejects.toThrow("формат");
    expect(called).toBe(false);
    await expect(
      new TelegramClient(TEST_TOKEN, fake).call("getMe"),
    ).rejects.not.toThrow(TEST_TOKEN);
    const failure: typeof fetch = async () =>
      new Response(
        JSON.stringify({ ok: false, error_code: 401, description: TEST_TOKEN }),
      );
    await expect(
      new TelegramClient(TEST_TOKEN, failure).call("getMe"),
    ).rejects.toThrow("недействителен");
  });
});
describe("durable Telegram path", () => {
  it("dispatches multiple starts to their own branches and keeps generic /start as fallback", async () => {
    const { repo, engine, sent, key, clock } = await setup();
    const flow = structuredClone(demoFlow);
    flow.nodes.push(
      {
        ...createBlock("start", "promo-start", { x: 0, y: 600 }),
        text: "/lesson; promo",
      },
      {
        ...createBlock("message", "promo-message", { x: 400, y: 600 }),
        text: "Промо-ветка",
      },
    );
    flow.edges.push({
      id: "promo-edge",
      source: "promo-start",
      target: "promo-message",
      sourceHandle: "next",
    });
    await repo.activate("42", flow);
    const inputs = [
      "/start",
      "/lesson",
      "/start promo",
      "promo",
      "/start another",
    ];
    for (const [index, input] of inputs.entries()) {
      await engine.ingest("42", {
        ...start(index + 1),
        message: { ...start().message, text: input },
      });
      expect((await repo.session(key))?.nodeId).toBe(
        index === 0 || index === 4 ? "start" : "promo-start",
      );
      await engine.drainOne(clock + index * 4000);
      await engine.drainOne(clock + index * 4000 + 2000);
      const messages = sent.filter((call) => call.method === "sendMessage");
      expect(messages).toHaveLength(index + 1);
      expect(messages.at(-1)?.body.text).toBe(
        index === 0 || index === 4
          ? flow.nodes[1].text.replaceAll("#{name}", "Алексей")
          : "Промо-ветка",
      );
    }
  });
  it.each([
    "/lesson@flowbot_test",
    "/help",
    "promo",
    "/start@flowbot_test promo",
    "/start campaign",
  ])(
    "starts once for alternative %s and ignores unrelated inputs without cancelling work",
    async (input) => {
      const { repo, engine, key, sent, clock } = await setup();
      const flow = structuredClone(demoFlow);
      flow.nodes[0].text = "/lesson; /help; promo; /start campaign; promo;";
      await repo.activate("42", flow);
      await engine.ingest("42", {
        ...start(),
        message: { ...start().message, text: input },
      });
      const session = await repo.session(key);
      expect(session?.nodeId).toBe("start");
      await engine.ingest("42", {
        ...start(2),
        message: { ...start().message, text: "/start unrelated" },
      });
      expect((await repo.session(key))?.runId).toBe(session?.runId);
      const pending = await repo.db
        .prepare("SELECT count(*) AS n FROM jobs WHERE state='pending'")
        .get();
      expect(Number(pending?.n)).toBe(1);
      await engine.drainOne(clock);
      await engine.drainOne(clock + 2000);
      expect(sent.filter((call) => call.method === "sendMessage")).toHaveLength(
        1,
      );
      await engine.ingest("42", {
        ...start(3),
        message: { ...start().message, text: "/stop@flowbot_test" },
      });
      expect((await repo.session(key))?.stopped).toBe(true);
      await engine.ingest("42", {
        ...start(4),
        message: { ...start().message, text: "/unknown" },
      });
      expect((await repo.session(key))?.stopped).toBe(true);
      await engine.ingest("42", {
        ...start(5),
        message: { ...start().message, text: input },
      });
      expect((await repo.session(key))?.stopped).toBe(false);
      expect((await repo.session(key))?.runId).not.toBe(session?.runId);
    },
  );
  it.each<[DelayUnit, number]>([
    ["seconds", 2000],
    ["minutes", 120000],
    ["hours", 7200000],
    ["days", 172800000],
  ])(
    "persists a %s delay and does not continue before it is due",
    async (unit, milliseconds) => {
      const { repo, engine, key } = await setup();
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now);
      const flow = structuredClone(demoFlow);
      flow.nodes = flow.nodes.filter((node) =>
        ["start", "delay", "tag"].includes(node.id),
      );
      flow.nodes.find((node) => node.kind === "delay")!.delay = {
        value: 2,
        unit,
      };
      flow.edges = [
        {
          id: "start-delay",
          source: "start",
          target: "delay",
          sourceHandle: "next",
        },
        {
          id: "delay-tag",
          source: "delay",
          target: "tag",
          sourceHandle: "next",
        },
      ];
      await repo.activate("42", flow);
      await engine.ingest("42", start());
      await engine.drainOne(now);
      await engine.drainOne(now);
      const job = await repo.db
        .prepare("SELECT due FROM jobs WHERE node_id='tag' AND state='pending'")
        .get();
      expect(job?.due).toBe(now + milliseconds);
      const resumed = new LocalEngine(repo);
      await resumed.recover();
      expect(await resumed.drainOne(now + milliseconds - 1)).toBe(false);
      expect((await repo.session(key))?.tags).toEqual([]);
      expect(await resumed.drainOne(now + milliseconds)).toBe(true);
      expect((await repo.session(key))?.tags).toEqual([
        flow.nodes.find((node) => node.id === "tag")!.tag,
      ]);
    },
  );
  it("deduplicates updates and callbacks, persists delay and respects /stop", async () => {
    const { repo, engine, sent, key, clock } = await setup();
    await engine.ingest("42", start());
    await engine.ingest("42", start());
    await engine.drainOne(clock);
    await engine.drainOne(clock + 2000);
    expect(sent.filter((call) => call.method === "sendMessage")).toHaveLength(
      1,
    );
    const callback =
      sent[0].body.reply_markup.inline_keyboard[0][0].callback_data;
    expect(callback.length).toBeLessThanOrEqual(64);
    const update = {
      update_id: 2,
      callback_query: {
        id: "query-1",
        data: callback,
        from: { id: 123 },
        message: { chat: { id: 123, type: "private" } },
      },
    };
    await engine.ingest("42", update);
    await engine.ingest("42", { ...update, update_id: 3 });
    await engine.drainOne(clock + 4000);
    await engine.drainOne(clock + 6000);
    expect(sent.filter((call) => call.method === "sendMessage")).toHaveLength(
      2,
    );
    expect((await repo.session(key))?.tags).toEqual([]);
    const delayed = (await repo.db
      .prepare("SELECT due FROM jobs WHERE state='pending'")
      .get()) as {
      due: number;
    };
    expect(delayed.due).toBeGreaterThan(Date.now() + 29 * 60000);
    await engine.ingest("42", {
      ...start(4),
      message: { ...start().message, text: "/stop" },
    });
    await engine.drainOne(clock + 8000);
    await engine.drainOne(clock + 2000000);
    expect((await repo.session(key))?.stopped).toBe(true);
    expect((await repo.session(key))?.tags).toEqual([]);
    expect(
      JSON.stringify(
        await repo.db.prepare("SELECT payload FROM sessions").get(),
      ),
    ).not.toContain("Алексей");
  });
  it("reschedules a confirmed 429 and keeps unknown sends from being replayed", async () => {
    let calls = 0;
    const limited: typeof fetch = async () => {
      calls++;
      return new Response(
        JSON.stringify(
          calls === 1
            ? { ok: false, error_code: 429, parameters: { retry_after: 3 } }
            : { ok: true, result: {} },
        ),
      );
    };
    const a = await setup(limited);
    await a.engine.ingest("42", start());
    await a.engine.drainOne(a.clock);
    await a.engine.drainOne(a.clock + 2000);
    expect(
      (
        await a.repo.db
          .prepare("SELECT state FROM jobs WHERE node_id='welcome'")
          .get()
      )?.state,
    ).toBe("pending");
    await a.engine.drainOne(a.clock + 6000);
    expect(calls).toBe(2);
    const broken: typeof fetch = async () => {
      throw new Error("connection lost");
    };
    const b = await setup(broken);
    await b.engine.ingest("42", start());
    await b.engine.drainOne(b.clock);
    await b.engine.drainOne(b.clock + 2000);
    await b.engine.recover();
    expect(
      (
        await b.repo.db
          .prepare("SELECT state FROM jobs WHERE node_id='welcome'")
          .get()
      )?.state,
    ).toBe("unknown");
    expect(await b.engine.drainOne(b.clock + 999999)).toBe(false);
  });
  it("sends a video with caption and keyboard through the matching Telegram method", async () => {
    const { repo, engine, sent, clock } = await setup();
    const flow = structuredClone(demoFlow);
    flow.nodes[1].attachment = {
      kind: "video",
      url: "https://example.com/lesson.mp4",
    };
    await repo.activate("42", flow);
    await engine.ingest("42", start());
    await engine.drainOne(clock);
    await engine.drainOne(clock + 2000);
    expect(sent[0].method).toBe("sendVideo");
    expect(sent[0].body.video).toBe("https://example.com/lesson.mp4");
    expect(sent[0].body.caption).toContain("Алексей");
    expect(sent[0].body.reply_markup.inline_keyboard).toHaveLength(2);
  });
  it.each([false, true])(
    "sends 5000 characters without splitting and fails the block on Telegram 400 (media=%s)",
    async (media) => {
      const calls: { method: string; body: any }[] = [];
      const { repo, engine, clock } = await setup(async (url, init) => {
        calls.push({
          method: String(url).split("/").at(-1)!,
          body: JSON.parse(String(init?.body)),
        });
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description: "Bad Request: message is too long",
          }),
        );
      });
      const flow = structuredClone(demoFlow);
      const node = flow.nodes[1];
      node.text = "я".repeat(5000);
      node.buttons = [];
      node.attachment = media
        ? { kind: "video", url: "https://example.com/lesson.mp4" }
        : null;
      const next = createBlock("action", "after-long-message", {
        x: 600,
        y: 0,
      });
      flow.nodes = [flow.nodes[0], node, next];
      flow.edges = [
        flow.edges[0],
        {
          id: "after-long",
          source: node.id,
          sourceHandle: "next",
          target: next.id,
        },
      ];
      await repo.activate("42", flow);
      await engine.ingest("42", start());
      await engine.drainOne(clock);
      await engine.drainOne(clock + 2000);
      expect(calls).toHaveLength(1);
      expect(calls[0].method).toBe(media ? "sendVideo" : "sendMessage");
      expect(calls[0].body[media ? "caption" : "text"]).toBe(node.text);
      expect(
        (
          await repo.db
            .prepare("SELECT state FROM jobs WHERE node_id=?")
            .get(node.id)
        )?.state,
      ).toBe("failed");
    expect((await repo.bot("42"))?.last_error).toContain("Telegram отклонил запрос");
      expect(await engine.drainOne(clock + 4000)).toBe(false);
      expect(
        (
          await repo.db
            .prepare("SELECT COUNT(*) AS n FROM jobs WHERE node_id=?")
            .get(next.id)
        )?.n,
      ).toBe(0);
    },
  );
  it("sends mixed URL/callback buttons and HTML, escaping subscriber data", async () => {
    const { repo, engine, sent, key, clock } = await setup();
    const flow = structuredClone(demoFlow),
      node = flow.nodes[1];
    node.textFormat = "html";
    node.text = "<b>Привет, {first_name}!</b> &amp; <i>{username}</i>";
    node.buttons[0].style = "success";
    node.buttons[1].style = "danger";
    node.buttons.push({
      id: "site",
      label: "Сайт",
      action: "url",
      url: "https://example.com/?a=1&b=2",
      style: "primary",
    });
    await repo.activate("42", flow);
    const update = start();
    update.message.from.first_name = "<b>А & Б</b>";
    await engine.ingest("42", update);
    await engine.drainOne(clock);
    await engine.drainOne(clock + 2000);
    expect(sent[0].body.parse_mode).toBe("HTML");
    expect(sent[0].body.text).toBe(
      "<b>Привет, &lt;b&gt;А &amp; Б&lt;/b&gt;!</b> &amp; <i></i>",
    );
    const keyboard = sent[0].body.reply_markup.inline_keyboard;
    expect(keyboard[0][0].style).toBe("success");
    expect(keyboard[1][0].style).toBe("danger");
    expect(keyboard[0][0].callback_data).toBeTruthy();
    expect(keyboard[2][0]).toEqual({
      text: "Сайт",
      url: "https://example.com/?a=1&b=2",
      style: "primary",
    });
    expect((await repo.session(key))?.waiting).toBe(true);
    expect(
      (await repo.db.prepare("SELECT COUNT(*) AS n FROM tickets").get())?.n,
    ).toBe(2);
    await engine.ingest("42", {
      update_id: 2,
      callback_query: {
        id: "callback",
        from: { id: 123 },
        message: { chat: { id: 123, type: "private" } },
        data: keyboard[1][0].callback_data,
      },
    });
    expect((await repo.session(key))?.nodeId).toBe("price");
  });
  it("continues after a message containing only URL buttons instead of waiting forever", async () => {
    const { repo, engine, sent, key, clock } = await setup();
    const flow = structuredClone(demoFlow);
    flow.nodes = flow.nodes.filter((node) =>
      ["start", "welcome", "tag"].includes(node.id),
    );
    flow.nodes[1].buttons = [
      { id: "site", label: "Сайт", action: "url", url: "https://example.com" },
    ];
    flow.nodes[1].textFormat = "html";
    flow.nodes[1].text = "<b>Фото</b>";
    flow.nodes[1].attachment = {
      kind: "image",
      url: "https://example.com/a.png",
    };
    flow.edges = [
      { id: "start", source: "start", target: "welcome", sourceHandle: "next" },
      { id: "next", source: "welcome", target: "tag", sourceHandle: "next" },
    ];
    await repo.activate("42", flow);
    await engine.ingest("42", start());
    await engine.drainOne(clock);
    await engine.drainOne(clock + 2000);
    await engine.drainOne(clock + 4000);
    expect(sent[0].method).toBe("sendPhoto");
    expect(sent[0].body.caption).toBe("<b>Фото</b>");
    expect(sent[0].body.reply_markup.inline_keyboard[0][0]).not.toHaveProperty(
      "style",
    );
    expect(sent[0].body.parse_mode).toBe("HTML");
    expect((await repo.session(key))?.waiting).toBe(false);
    expect((await repo.session(key))?.tags).toContain("интерес к обучению");
    expect(
      (await repo.db.prepare("SELECT COUNT(*) AS n FROM tickets").get())?.n,
    ).toBe(0);
  });
  it("shares per-chat/per-bot budgets and allows only one local worker lease", async () => {
    const { repo, key } = await setup();
    expect(await repo.lease("a")).toBe(true);
    expect(await repo.lease("b")).toBe(false);
    const now = Date.now();
    expect(await repo.reserve("42", key, now)).toBe(now);
    expect(await repo.reserve("42", key, now + 60)).toBe(now + 1100);
    expect(await repo.reserve("42", "another-chat", now + 60)).toBe(now + 60);
  });
});
