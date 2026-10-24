import { afterEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { demoFlow } from "@killer-sb/domain";
import { editorPermissions } from "@killer-sb/domain/collaboration";
import { LocalRepository, type Session } from "./index";
import { CollaborationRepository } from "./collaboration";
import { BroadcastRepository } from "./broadcasts";
import { BroadcastDelivery } from "./broadcast-delivery";
import { LocalEngine } from "./engine";
import { TelegramClient } from "./telegram";
import { testDatabase, cleanTestDatabases } from "./test-database";

const opened: LocalRepository[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const repo of opened.splice(0)) await repo.db.close();
  await cleanTestDatabases();
});
async function setup(transport?: typeof fetch) {
  const key = randomBytes(32),
    database = await testDatabase();
  const repo = new LocalRepository(database, key);
  opened.push(repo);
  const collaboration = new CollaborationRepository(repo);
  const owner = await collaboration.register({
    name: "Автор",
    email: `${randomUUID()}@example.test`,
    password: "test-password-only-2026",
  });
  const project = owner.projects[0].id;
  for (const id of ["42", "43"]) {
    await repo.saveBot(id, "Тест", "test_bot", "FAKE_TOKEN", project);
    await repo.activate(id, demoFlow);
  }
  const calls: { bot: string; method: string; body: any }[] = [];
  const api = (id: string) =>
    new TelegramClient("FAKE_TOKEN", async (url, init) => {
      calls.push({
        bot: id,
        method: String(url).split("/").at(-1)!,
        body: JSON.parse(String(init?.body)),
      });
      return transport
        ? transport(url, init)
        : new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
    });
  const engine = new LocalEngine(repo, api);
  const delivery = new BroadcastDelivery(repo);
  const broadcasts = new BroadcastRepository(collaboration);
  const contact = async (bot: string, chat: number, stopped = false) => {
    const session: Session = {
      chatId: chat,
      firstName: "<Аня>",
      username: "anya",
      flowId: (await repo.bot(bot))!.active_flow!,
      runId: randomUUID(),
      nodeId: "welcome",
      step: 7,
      waiting: true,
      tags: ["ученик"],
      stopped,
    };
    const id = repo.sessionKey(bot, chat);
    await repo.putSession(id, bot, session);
    return { id, session };
  };
  const plan = (bots = ["42"]) =>
    broadcasts.create(owner.user.id, project, {
      name: "Урок",
      text: "Приглашение",
      botIds: bots,
      scheduledAt: Date.now() + 1000,
    });
  const get = (id: string) => broadcasts.get(owner.user.id, project, id);
  return {
    repo,
    key,
    database,
    owner,
    collaboration,
    project,
    broadcasts,
    engine,
    delivery,
    calls,
    api,
    contact,
    plan,
    get,
    clock: Date.now() + 2000,
  };
}
async function drain(engine: LocalEngine, clock: number, steps = 4) {
  for (let i = 0; i < steps; i++) await engine.drainOne(clock + i * 1500);
}

describe("durable broadcast sender", () => {
  it.each([false, true])(
    "records Telegram's rejection of an unsplit 5000-character broadcast (media=%s)",
    async (media) => {
      const s = await setup(
        async () =>
          new Response(
            JSON.stringify({
              ok: false,
              error_code: 400,
              description: "Bad Request: message is too long",
            }),
          ),
      );
      const contact = await s.contact("42", 1);
      const text = "я".repeat(5000);
      const campaign = await s.broadcasts.create(s.owner.user.id, s.project, {
        name: "Длинное сообщение",
        text,
        botIds: ["42"],
        scheduledAt: Date.now() + 1000,
        ...(media
          ? {
              attachment: {
                kind: "video",
                url: "https://example.com/lesson.mp4",
              },
            }
          : {}),
      });
      await s.delivery.tick(s.clock);
      await drain(s.engine, s.clock);
      await s.delivery.tick(s.clock + 10000);
      expect(s.calls).toHaveLength(1);
      expect(s.calls[0].method).toBe(media ? "sendVideo" : "sendMessage");
      expect(s.calls[0].body[media ? "caption" : "text"]).toBe(text);
      expect(await s.get(campaign.id)).toMatchObject({
        state: "error",
        delivery: {
          failed: 1,
          sent: 0,
          error: expect.stringContaining("Не все сообщения отправлены"),
        },
      });
      expect(await s.repo.session(contact.id)).toEqual(contact.session);
      await s.engine.recover();
      await drain(s.engine, s.clock + 20000);
      expect(s.calls).toHaveLength(1);
    },
  );
  it("waits for the scheduled time, snapshots only selected project bots and sends once without changing a live funnel", async () => {
    const s = await setup();
    const original = await s.contact("42", 1);
    await s.contact("43", 2);
    await s.contact("42", 3, true);
    const campaign = await s.plan();
    expect(await s.delivery.tick(campaign.scheduledAt! - 1)).toBe(false);
    await s.delivery.tick(s.clock);
    const later = await s.contact("42", 4);
    await drain(s.engine, s.clock);
    await s.delivery.tick(s.clock + 10000);
    expect(s.calls.filter((c) => c.method === "sendMessage")).toHaveLength(1);
    expect(s.calls[0].body.chat_id).toBe(1);
    expect(await s.get(campaign.id)).toMatchObject({
      state: "sent",
      recipientCount: 1,
      delivery: { sent: 1, failed: 0, preparing: false },
    });
    expect(await s.repo.session(original.id)).toEqual(original.session);
    expect(await s.repo.session(later.id)).toEqual(later.session);
    await s.engine.recover();
    await drain(s.engine, s.clock + 20000);
    expect(s.calls).toHaveLength(1);
  });

  it("sends immutable HTML/media/styles/links and handles a transition in its own captured scenario", async () => {
    const s = await setup();
    const original = await s.contact("42", 123);
    const flow = structuredClone(demoFlow),
      block = flow.nodes.find((n) => n.id === "welcome")!;
    block.text = "<b>Привет, {first_name}</b>";
    block.textFormat = "html";
    block.attachment = { kind: "video", url: "https://example.test/video.mp4" };
    block.buttons[0].style = "success";
    block.buttons.push({
      id: "site",
      label: "Сайт",
      action: "url",
      url: "https://example.test/lesson",
      style: "primary",
    });
    await s.collaboration.importLegacy(s.owner.user.id, s.project, {
      schemaVersion: 1,
      flow,
      publication: null,
    });
    let campaign = await s.broadcasts.createFromBlock(
      s.owner.user.id,
      s.project,
      {
        documentId: flow.id,
        blockId: block.id,
        revision: 0,
        requestId: randomUUID(),
      },
    );
    campaign = await s.broadcasts.update(
      s.owner.user.id,
      s.project,
      campaign.id,
      campaign.revision,
      {
        name: campaign.name,
        text: campaign.text,
        botIds: ["42"],
        scheduledAt: null,
      },
    );
    await s.broadcasts.start(
      s.owner.user.id,
      s.project,
      campaign.id,
      campaign.revision,
    );
    await s.delivery.tick(s.clock);
    await drain(s.engine, s.clock);
    const message = s.calls.find((c) => c.method === "sendVideo")!;
    expect(message.body).toMatchObject({
      caption: "<b>Привет, &lt;Аня&gt;</b>",
      parse_mode: "HTML",
      video: block.attachment.url,
    });
    const buttons = message.body.reply_markup.inline_keyboard;
    expect(buttons[0][0].style).toBe("success");
    expect(buttons[2][0]).toMatchObject({
      url: "https://example.test/lesson",
      style: "primary",
    });
    const callback = (id: number, bot = "42") =>
      s.engine.ingest(bot, {
        update_id: id,
        callback_query: {
          id: `cb${id}`,
          from: { id: 123 },
          message: { chat: { id: 123, type: "private" } },
          data: buttons[0][0].callback_data,
        },
      });
    await callback(1, "43");
    expect(s.calls.at(-1)?.body.text).toBe("Кнопка больше не активна");
    await callback(2);
    expect(s.calls.at(-1)?.body.text).toBeUndefined();
    await drain(s.engine, s.clock + 15000, 1);
    expect(s.calls.at(-1)?.body.text).toBe(
      flow.nodes.find((n) => n.id === "courses")!.text,
    );
    expect(await s.repo.session(original.id)).toEqual(original.session);
    await callback(3);
    expect(s.calls.at(-1)?.body.text).toBe("Кнопка больше не активна");
    await s.delivery.tick(s.clock + 20000);
    expect((await s.get(campaign.id)).delivery?.sent).toBe(1);
  });

  it("reports an empty audience and never automatically arms a plan saved before the sender existed", async () => {
    const s = await setup();
    const legacy = await s.plan();
    await s.repo.db
      .prepare("DELETE FROM broadcast_runs WHERE broadcast_id=?")
      .run(legacy.id);
    expect(await s.delivery.tick(s.clock)).toBe(false);
    expect((await s.get(legacy.id)).delivery).toBeNull();
    await s.broadcasts.start(
      s.owner.user.id,
      s.project,
      legacy.id,
      legacy.revision,
    );
    await s.delivery.tick(s.clock);
    expect(await s.get(legacy.id)).toMatchObject({
      state: "error",
      recipientCount: 0,
      delivery: { error: expect.stringContaining("Нет получателей") },
    });
    expect(s.calls).toHaveLength(0);
  });

  it("honours /stop after fanout and shares the real chat budget with the original funnel", async () => {
    const s = await setup();
    const contact = await s.contact("42", 1);
    const campaign = await s.plan();
    await s.delivery.tick(s.clock);
    await s.repo.reserve("42", contact.id, s.clock);
    await s.engine.drainOne(s.clock + 100);
    expect(s.calls).toHaveLength(0);
    await s.repo.putSession(contact.id, "42", {
      ...contact.session,
      stopped: true,
    });
    await drain(s.engine, s.clock + 2000);
    await s.delivery.tick(s.clock + 10000);
    expect(s.calls).toHaveLength(0);
    expect(await s.get(campaign.id)).toMatchObject({
      state: "error",
      delivery: { sent: 0, skipped: 1 },
    });
  });

  it("stops pending deliveries while allowing an already started request to finish", async () => {
    let release!: (value: Response) => void;
    const s = await setup(
      async () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    await s.contact("42", 1);
    await s.contact("42", 2);
    const campaign = await s.plan();
    await s.delivery.tick(s.clock);
    const sending = s.engine.drainOne(s.clock);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const current = await s.get(campaign.id);
    await s.broadcasts.stop(
      s.owner.user.id,
      s.project,
      campaign.id,
      current.revision,
    );
    release(
      new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })),
    );
    await sending;
    await drain(s.engine, s.clock + 20000);
    await s.delivery.tick(s.clock + 30000);
    expect(s.calls).toHaveLength(1);
    expect(await s.get(campaign.id)).toMatchObject({
      state: "stopped",
      delivery: { sent: 1, skipped: 1 },
    });
    await expect(
      s.broadcasts.start(
        s.owner.user.id,
        s.project,
        campaign.id,
        (await s.get(campaign.id)).revision,
      ),
    ).rejects.toThrow("уже запускалась");
  });

  it("persists retry_after, lets another bot send and retries only a confirmed 429 rejection", async () => {
    let attempt = 0;
    const s = await setup(
      async () =>
        new Response(
          JSON.stringify(
            ++attempt === 1
              ? { ok: false, error_code: 429, parameters: { retry_after: 30 } }
              : { ok: true, result: { message_id: 1 } },
          ),
        ),
    );
    await s.contact("42", 1);
    await s.contact("43", 2);
    const campaign = await s.plan(["42", "43"]);
    await s.delivery.tick(s.clock);
    vi.spyOn(Date, "now").mockReturnValue(s.clock);
    await s.engine.drainOne(s.clock);
    const first = s.calls[0].bot;
    expect((await s.repo.bot(first))?.cooldown).toBe(s.clock + 30000);
    await s.engine.drainOne(s.clock + 100);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1].bot).not.toBe(first);
    await s.engine.drainOne(s.clock + 1000);
    expect(s.calls).toHaveLength(2);
    await s.engine.drainOne(s.clock + 31000);
    await s.delivery.tick(s.clock + 32000);
    expect(await s.get(campaign.id)).toMatchObject({
      state: "sent",
      delivery: { sent: 2 },
    });
  });

  it("does not retry ambiguous network results, including recovery of a request in flight", async () => {
    const s = await setup(async () => {
      throw new Error("FAKE_TOKEN should never leak");
    });
    await s.contact("42", 1);
    const campaign = await s.plan();
    await s.delivery.tick(s.clock);
    await drain(s.engine, s.clock);
    await s.engine.recover();
    await s.delivery.tick(s.clock + 10000);
    const result = await s.get(campaign.id);
    expect(result).toMatchObject({
      state: "error",
      delivery: { sent: 0, unknown: 1 },
    });
    expect(JSON.stringify(result)).not.toContain("FAKE_TOKEN");
    await drain(s.engine, s.clock + 20000);
    expect(s.calls).toHaveLength(1);
    const another = await s.plan();
    await s.delivery.tick(s.clock + 30000);
    await s.repo.db
      .prepare(
        "UPDATE jobs SET state='sending' WHERE id IN (SELECT job_id FROM broadcast_deliveries WHERE broadcast_id=?)",
      )
      .run(another.id);
    await s.engine.recover();
    await s.delivery.tick(s.clock + 40000);
    expect((await s.get(another.id)).delivery?.unknown).toBe(1);
  });

  it("records blocked recipients as failures and opts the real subscription out", async () => {
    const s = await setup(
      async () => new Response(JSON.stringify({ ok: false, error_code: 403 })),
    );
    const contact = await s.contact("42", 1);
    const campaign = await s.plan();
    await s.delivery.tick(s.clock);
    await drain(s.engine, s.clock);
    await s.delivery.tick(s.clock + 10000);
    expect((await s.repo.session(contact.id))?.stopped).toBe(true);
    expect(await s.get(campaign.id)).toMatchObject({
      state: "error",
      delivery: { failed: 1 },
    });
  });

  it("bounds ready jobs and encrypted execution state instead of loading the whole audience", async () => {
    const s = await setup();
    await s.repo.transaction(async () => {
      for (let chat = 1; chat <= 501; chat++) await s.contact("42", chat);
    });
    const campaign = await s.plan();
    for (let i = 0; i < 6; i++) await s.delivery.tick(s.clock + i);
    expect(
      (
        await s.repo.db
          .prepare("SELECT COUNT(*) AS n FROM jobs WHERE state='pending'")
          .get()
      ).n,
    ).toBe(500);
    expect(
      (
        await s.repo.db
          .prepare(
            "SELECT COUNT(*) AS n FROM broadcast_deliveries WHERE state='unscanned'",
          )
          .get()
      ).n,
    ).toBe(1);
    expect((await s.get(campaign.id)).delivery?.preparing).toBe(true);
    expect(
      JSON.stringify(
        await s.repo.db.prepare("SELECT * FROM broadcast_sessions").all(),
      ),
    ).not.toContain("<Аня>");
  });

  it("claims jobs atomically across the pool and refuses a publisher-less start", async () => {
    const s = await setup();
    await s.contact("42", 1);
    const campaign = await s.plan();
    await s.delivery.tick(s.clock);
    const repos = [s.repo];
    if (s.database !== ":memory:") {
      const other = new LocalRepository(s.database, s.key);
      opened.push(other);
      repos.push(other);
    }
    await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        new LocalEngine(repos[i % repos.length], s.api).drainOne(s.clock),
      ),
    );
    expect(s.calls).toHaveLength(1);
    await s.delivery.tick(s.clock + 10000);
    expect((await s.get(campaign.id)).delivery?.sent).toBe(1);
    const editor = await s.collaboration.register({
      name: "Редактор",
      email: `${randomUUID()}@example.test`,
      password: "test-password-only-2026",
    });
    await s.collaboration.changeMember(s.owner.user.id, s.project, {
      email: editor.user.email,
      permissions: editorPermissions,
    });
    const draft = await s.broadcasts.create(editor.user.id, s.project, {
      name: "Черновик",
      text: "Текст",
      botIds: ["42"],
      scheduledAt: null,
    });
    await expect(
      s.broadcasts.start(editor.user.id, s.project, draft.id, draft.revision),
    ).rejects.toThrow("Недостаточно прав");
  });
  it("prioritizes an interactive funnel job over the campaign and finishes a disabled bot with a visible error", async () => {
    const s = await setup();
    await s.contact("42", 1);
    const interactive = await s.contact("42", 2);
    const campaign = await s.plan();
    await s.delivery.tick(s.clock);
    await s.repo.queue("42", interactive.id, interactive.session, s.clock);
    await s.engine.drainOne(s.clock);
    expect(s.calls[0].body.chat_id).toBe(2);
    await s.repo.pause("42");
    await s.delivery.tick(s.clock + 10000);
    expect(await s.get(campaign.id)).toMatchObject({
      state: "error",
      delivery: { failed: 2, error: expect.stringContaining("Бот остановлен") },
    });
  });
  it("resumes fanout after a coordinator restart and reconciles every initial delivery exactly once", async () => {
    const s = await setup();
    await s.repo.transaction(async () => {
      for (let i = 1; i <= 105; i++) await s.contact("42", i);
    });
    const campaign = await s.plan();
    await s.delivery.tick(s.clock);
    const recovered = new BroadcastDelivery(s.repo);
    await recovered.tick(s.clock + 1);
    await drain(s.engine, s.clock + 2000, 105);
    await recovered.tick(s.clock + 200000);
    await recovered.tick(s.clock + 200001);
    expect(s.calls).toHaveLength(105);
    expect(await s.get(campaign.id)).toMatchObject({
      state: "sent",
      recipientCount: 105,
      delivery: { sent: 105, failed: 0, unknown: 0, preparing: false },
    });
    expect(
      (
        await s.repo.db
          .prepare(
            "SELECT COUNT(*) AS n FROM broadcast_deliveries WHERE state='sent'",
          )
          .get()
      ).n,
    ).toBe(105);
  }, 20000);
});
