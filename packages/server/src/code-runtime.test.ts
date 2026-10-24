import { afterEach, describe, it, expect, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { demoFlow } from "@killer-sb/domain";
import { LocalRepository } from "./index";
import { LocalEngine } from "./engine";
import { TelegramClient } from "./telegram";
import { openCodeLink } from "./code-links";
import { testDatabase, cleanTestDatabases } from "./test-database";
const repos: LocalRepository[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  for (const repo of repos.splice(0)) await repo.db.close();
  await cleanTestDatabases();
});
async function fixture(code: string) {
  const repo = new LocalRepository(await testDatabase(), randomBytes(32));
  repos.push(repo);
  await repo.saveBot("42", "Test", "test", "123:FAKE_ONLY");
  const flow = structuredClone(demoFlow);
  flow.nodes[1].code = code;
  flow.nodes[1].text = "#{name}: #{total}";
  flow.nodes[1].buttons = [];
  flow.edges = flow.edges.filter((e) => e.source === flow.nodes[0].id);
  flow.nodes = flow.nodes.slice(0, 2);
  await repo.activate("42", flow);
  const calls: { method: string; body: any }[] = [];
  let response: {
    ok: boolean;
    result?: any;
    error_code?: number;
    parameters?: any;
  } = { ok: true, result: { message_id: 50 } };
  const engine = new LocalEngine(
    repo,
    () =>
      new TelegramClient("123:FAKE_ONLY", async (url, init) => {
        calls.push({
          method: String(url).split("/").at(-1)!,
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify(response));
      }),
  );
  await engine.ingest("42", {
    update_id: 1,
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      chat: { id: 123, type: "private" },
      from: { id: 123, first_name: "Аня" },
      text: "/start",
    },
  });
  const key = repo.sessionKey("42", 123);
  async function drain(n = 10) {
    for (let i = 0; i < n; i++) {
      const pending = await repo.db
        .prepare(
          "SELECT due FROM jobs WHERE state='pending' ORDER BY due LIMIT 1",
        )
        .get();
      if (!pending) break;
      vi.setSystemTime(Math.max(Date.now() + 1200, pending.due));
      await engine.drainOne(Date.now());
    }
  }
  vi.useFakeTimers({ toFake: ["Date"] });
  return {
    flow,
    repo,
    engine,
    calls,
    key,
    drain,
    setResponse: (r: typeof response) => (response = r),
  };
}
describe("durable Code worker integration", () => {
  it("shares the real group rate limit across independent event sessions", async () => {
    const f = await fixture("total=1");
    await f.drain();
    vi.setSystemTime(Date.now() + 1200);
    f.calls.splice(0);
    f.flow.nodes[0].text = "event:message";
    f.flow.nodes[1].code = "";
    f.flow.nodes[1].text = "Hello #{name}";
    await f.repo.activate("42", f.flow);
    for (const user of [123, 456])
      await f.engine.ingest("42", {
        update_id: 80 + user,
        message: {
          message_id: 80 + user,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100, type: "supergroup" },
          from: { id: user, first_name: "User" },
          text: "hello",
        },
      });
    for (let i = 0; i < 6; i++) await f.engine.drainOne(Date.now());
    expect(f.calls).toHaveLength(1);
    await f.drain();
    expect(f.calls).toHaveLength(2);
  });
  it("answers explicit checkout handlers ahead of ordinary pending messages", async () => {
    const f = await fixture("total=1");
    const start = {
      ...structuredClone(f.flow.nodes[0]),
      id: "checkout-start",
      text: "event:pre_checkout_query",
    };
    const answer = {
      ...structuredClone(f.flow.nodes[1]),
      id: "checkout-answer",
      text: "",
      code: 'tg_api("answerPreCheckoutQuery",{"pre_checkout_query_id": pre_checkout_query_id,"ok":False,"error_message":"Нет товара"})',
    };
    f.flow.nodes.push(start, answer);
    f.flow.edges.push({
      id: "checkout-edge",
      source: start.id,
      sourceHandle: "next",
      target: answer.id,
    });
    await f.repo.activate("42", f.flow);
    await f.engine.ingest("42", {
      update_id: 90,
      pre_checkout_query: {
        id: "urgent",
        from: { id: 123 },
        currency: "RUB",
        total_amount: 100,
        invoice_payload: "other",
      },
    });
    await f.drain(3);
    expect(f.calls[0]).toMatchObject({
      method: "answerPreCheckoutQuery",
      body: { pre_checkout_query_id: "urgent", ok: false },
    });
  });
  it("renders button labels and validates dynamic URLs before delivery", async () => {
    const f = await fixture('total=7\nlink="https://example.org/pay?id=7"');
    f.flow.nodes[1].buttons = [
      { id: "pay", label: "Оплатить #{total}", action: "url", url: "#{link}" },
    ];
    await f.repo.activate("42", f.flow);
    await f.engine.ingest("42", {
      update_id: 30,
      message: {
        message_id: 30,
        date: Math.floor(Date.now() / 1000),
        text: "/start",
        chat: { id: 123, type: "private" },
        from: { id: 123, first_name: "Аня" },
      },
    });
    await f.drain();
    expect(f.calls.at(-1)?.body.reply_markup.inline_keyboard).toEqual([
      [{ text: "Оплатить 7", url: "https://example.org/pay?id=7" }],
    ]);
    f.flow.nodes[1].code = 'link="javascript:alert(1)"';
    await f.repo.activate("42", f.flow);
    f.calls.splice(0);
    await f.engine.ingest("42", {
      update_id: 31,
      message: {
        message_id: 31,
        date: Math.floor(Date.now() / 1000),
        text: "/start",
        chat: { id: 123, type: "private" },
      },
    });
    await f.drain();
    expect(f.calls).toHaveLength(0);
    expect((await f.repo.bot("42"))?.last_error).toContain("Ссылка кнопки");
  });
  it("shares old action labels with Code and never resurrects a removed label", async () => {
    const f = await fixture(
      'before=has_label("Старая")\nremove_label("Старая")\nafter=has_label("Старая")\ntotal=1',
    );
    const session = (await f.repo.session(f.key))!;
    session.tags = ["Старая"];
    await f.repo.putSession(f.key, "42", session);
    await f.drain(20);
    const done = await f.repo.session(f.key);
    expect(done?.variables).toMatchObject({ before: true, after: false });
    expect(done?.tags).toEqual([]);
  });
  it("confirms only registered invoice amounts and routes successful payments", async () => {
    const f = await fixture(
      'tg_send_invoice("FAKE_PROVIDER",platform_id,"Заказ","Описание","RUB",[["Доступ",10.75]],None,"order-1")\ntotal=1',
    );
    await f.drain(12);
    for (const [updateId, amount, expected] of [
      [40, 1075, true],
      [41, 1076, false],
    ] as const) {
      await f.engine.ingest("42", {
        update_id: updateId,
        pre_checkout_query: {
          id: `q-${updateId}`,
          from: { id: 123 },
          invoice_payload: "order-1",
          currency: "RUB",
          total_amount: amount,
        },
      });
      expect(f.calls.at(-1)).toMatchObject({
        method: "answerPreCheckoutQuery",
        body: { ok: expected },
      });
    }
    f.flow.nodes[0].text = "event:successful_payment";
    f.flow.nodes[1].code = "total=payment_amount";
    await f.repo.activate("42", f.flow);
    await f.engine.ingest("42", {
      update_id: 42,
      message: {
        message_id: 42,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 123, type: "private" },
        from: { id: 123, first_name: "Аня" },
        successful_payment: {
          invoice_payload: "order-1",
          currency: "RUB",
          total_amount: 1075,
          telegram_payment_charge_id: "charge-1",
        },
      },
    } as any);
    await f.drain();
    expect(f.calls.at(-1)?.body.text).toBe("Аня: 10.75");
    const invoice = await f.repo.db
      .prepare("SELECT payload FROM telegram_invoices")
      .get();
    expect(invoice.payload).not.toContain("order-1");
  });
  it("routes poll totals back to the original group without altering the raw update", async () => {
    const f = await fixture('tg_send_poll(-100,"Выберите",["A","B"])\ntotal=1');
    f.setResponse({
      ok: true,
      result: { message_id: 50, chat: { id: -100 }, poll: { id: "poll-1" } },
    });
    await f.drain();
    f.flow.nodes[0].text = "event:poll";
    f.flow.nodes[1].code = 'total=tg_request["poll"]["total_voter_count"]';
    await f.repo.activate("42", f.flow);
    await f.engine.ingest("42", {
      update_id: 50,
      poll: { id: "poll-1", question: "Выберите", total_voter_count: 3 },
    });
    await f.drain();
    expect(f.calls.at(-1)).toMatchObject({
      body: { chat_id: -100, text: "Аня: 3" },
    });
    const row = await f.repo.db.prepare("SELECT id FROM event_sessions").get();
    const event = await f.repo.session(row.id);
    expect(event?.telegramUpdate).toEqual({
      update_id: 50,
      poll: { id: "poll-1", question: "Выберите", total_voter_count: 3 },
    });
  });
  it("serves project inline menus without creating a broadcast subscriber", async () => {
    const f = await fixture(
      'project.inline_bot=["Первый ответ","Второй ответ"]\ntotal=1',
    );
    await f.drain();
    await f.engine.ingest("42", {
      update_id: 60,
      inline_query: {
        id: "inline-1",
        from: { id: 456, first_name: "Пётр" },
        query: "первый",
      },
    });
    expect(f.calls.at(-1)).toMatchObject({
      method: "answerInlineQuery",
      body: { results: [{ type: "article", title: "Первый ответ" }] },
    });
    expect(await f.repo.session(f.repo.sessionKey("42", 456))).toBeNull();
  });
  it("binds group event buttons to their actor and retains the Business connection", async () => {
    const f = await fixture("total=1");
    await f.drain();
    f.flow.nodes[0].text = "event:business_message";
    f.flow.nodes[1].buttons = [
      { id: "next", label: "Дальше", action: "transition" },
    ];
    f.flow.nodes.push({
      ...structuredClone(f.flow.nodes[1]),
      id: "after",
      code: "total=2",
      buttons: [],
    });
    f.flow.edges.push({
      id: "after-edge",
      source: f.flow.nodes[1].id,
      sourceHandle: "next",
      target: "after",
    });
    await f.repo.activate("42", f.flow);
    f.calls.splice(0);
    await f.engine.ingest("42", {
      update_id: 70,
      business_message: {
        message_id: 70,
        date: Math.floor(Date.now() / 1000),
        chat: { id: -100, type: "supergroup" },
        from: { id: 123, first_name: "Аня" },
        text: "Hello",
        business_connection_id: "business-1",
        message_thread_id: 9,
      },
    });
    await f.drain();
    const sent = f.calls.at(-1)!.body;
    expect(sent).toMatchObject({
      chat_id: -100,
      business_connection_id: "business-1",
      message_thread_id: 9,
    });
    const ticket = sent.reply_markup.inline_keyboard[0][0].callback_data;
    await f.engine.ingest("42", {
      update_id: 71,
      callback_query: {
        id: "wrong",
        data: ticket,
        from: { id: 456 },
        message: { chat: { id: -100, type: "supergroup" } },
      },
    });
    await f.drain();
    expect(f.calls.filter((c) => c.method === "sendMessage")).toHaveLength(1);
    await f.engine.ingest("42", {
      update_id: 72,
      callback_query: {
        id: "right",
        data: ticket,
        from: { id: 123 },
        message: { chat: { id: -100, type: "supergroup" } },
      },
    });
    await f.drain();
    expect(f.calls.at(-1)).toMatchObject({
      method: "sendMessage",
      body: {
        text: "Аня: 2",
        business_connection_id: "business-1",
        message_thread_id: 9,
      },
    });
  });
  it("persists computed variables, renders names and reuses variables after /start", async () => {
    const f = await fixture("total=if(total==None,0,total)+1");
    await f.drain();
    expect(f.calls.at(-1)?.body.text).toBe("Аня: 1");
    expect((await f.repo.session(f.key))?.variables?.total).toBe(1);
    await f.engine.ingest("42", {
      update_id: 2,
      message: {
        message_id: 2,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 123, type: "private" },
        from: { id: 123, first_name: "Аня" },
        text: "/start",
      },
    });
    await f.drain();
    expect(f.calls.at(-1)?.body.text).toBe("Аня: 2");
  });
  it("journals Telegram effects and does not resend them when the final message is retried", async () => {
    const f = await fixture(
      'answer=tg_send_message(platform_id,"Из кода")\ntotal=answer["result"]["message_id"]',
    );
    await f.drain(2);
    expect(f.calls).toHaveLength(1);
    f.setResponse({
      ok: false,
      error_code: 429,
      parameters: { retry_after: 1 },
    });
    await f.drain(1);
    f.setResponse({ ok: true, result: { message_id: 51 } });
    await f.drain();
    expect(f.calls.filter((c) => c.body.text === "Из кода")).toHaveLength(1);
    expect(f.calls.at(-1)?.body.text).toBe("Аня: 50");
    const rows = await f.repo.db
      .prepare("SELECT payload FROM code_executions")
      .all();
    expect(rows[0].payload).not.toContain("Из кода");
  });
  it("replays Salebot syntax with typed nested references without duplicating Telegram sends", async () => {
    const f = await fixture(`price = '100'
quantity = '2'
local i = 1
cfg1 = {"chat_id": platform_id, "text": "Из кода: #{name}"}
answer = tg_api('sendMessage', #{cfg#{i}})
client.total = price + quantity
client.obsolete = 'remove me'
client.obsolete = ''
project.currency = 'RUB'`);
    await f.drain(2);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].body).toMatchObject({
      chat_id: 123,
      text: "Из кода: Аня",
    });
    f.setResponse({
      ok: false,
      error_code: 429,
      parameters: { retry_after: 1 },
    });
    await f.drain(1);
    f.setResponse({ ok: true, result: { message_id: 51 } });
    await f.drain();
    expect(
      f.calls.filter((call) => call.body.text === "Из кода: Аня"),
    ).toHaveLength(1);
    expect(f.calls.at(-1)?.body.text).toBe("Аня: 102");
    const variables = (await f.repo.session(f.key))?.variables;
    expect(variables?.total).toBe(102);
    expect(variables).not.toHaveProperty("obsolete");
    expect(variables).not.toHaveProperty("i");
  });
  it("marks an interrupted effect unknown and never repeats it on recovery", async () => {
    const f = await fixture('total=tg_send_message(platform_id,"Один раз")');
    await f.drain(1);
    const job = await f.repo.db
      .prepare("SELECT id FROM jobs WHERE state='pending'")
      .get();
    await f.repo.db
      .prepare("UPDATE jobs SET state='sending' WHERE id=?")
      .run(job.id);
    await f.engine.recover();
    await f.drain();
    expect(f.calls).toHaveLength(0);
    expect(
      (await f.repo.db.prepare("SELECT state FROM jobs WHERE id=?").get(job.id))
        .state,
    ).toBe("unknown");
  });
  it("fails code errors before sending and leaves the previous variables intact", async () => {
    const f = await fixture("total=1\nx=1/0");
    await f.drain();
    expect(f.calls).toHaveLength(0);
    expect((await f.repo.session(f.key))?.variables).toEqual({});
    expect((await f.repo.bot("42"))?.last_error).toContain("Код");
  });
  it("supports self variables, project lists and labels with encrypted receipts", async () => {
    const f = await fixture(
      'set_client_var(client_id,"total",7)\ncurrent=get_client_var(client_id,"total")\nunpack_list([10,20],"part")\nlist_id=create_list_if_not_exist("Участники")\nadd_to_list(list_id)\nmember=inlist(list_id)\nlabel=create_label_if_not_exist("Покупатель")\nadd_label("Покупатель")\nlabels=get_all_client_labels()\ntotal=current+part2',
    );
    await f.drain(25);
    const state = await f.repo.session(f.key);
    expect(state?.variables).toMatchObject({
      current: 7,
      total: 27,
      part1: 10,
      part2: 20,
      member: true,
    });
    expect(Object.values(state?.variables?.labels ?? {})).toEqual([
      "Покупатель",
    ]);
    expect(f.calls.at(-1)?.body.text).toBe("Аня: 27");
    const rows = await f.repo.db
      .prepare("SELECT payload FROM code_collections")
      .all();
    expect(
      rows.every(
        (r) =>
          !r.payload.includes("Покупатель") && !r.payload.includes("Участники"),
      ),
    ).toBe(true);
  });
  it("routes join requests separately and supplies the full Telegram event", async () => {
    const f = await fixture("total=1");
    await f.drain();
    const before = await f.repo.session(f.key);
    f.flow.nodes[0].text = "event:chat_join_request";
    f.flow.nodes[1].code =
      'tg_approve_chat_join_request(chat_id,user_id)\ntotal=tg_request["chat_join_request"]["from"]["id"]';
    f.flow.nodes[1].text = "";
    await f.repo.activate("42", f.flow);
    f.calls.splice(0);
    await f.engine.ingest("42", {
      update_id: 2,
      chat_join_request: {
        date: Math.floor(Date.now() / 1000),
        chat: { id: -100, type: "supergroup" },
        from: { id: 123, first_name: "Аня" },
        user_chat_id: 123,
      },
    });
    await f.drain(10);
    expect(f.calls).toEqual([
      {
        method: "approveChatJoinRequest",
        body: { chat_id: -100, user_id: 123 },
      },
    ]);
    expect((await f.repo.session(f.key))?.runId).toBe(before?.runId);
    const states = await f.repo.db
      .prepare("SELECT id FROM event_sessions")
      .all();
    expect(states).toHaveLength(1);
    const event = await f.repo.session(states[0].id);
    expect(event?.variables?.total).toBe(123);
    await f.engine.ingest("42", {
      update_id: 2,
      chat_join_request: {
        chat: { id: -100, type: "supergroup" },
        from: { id: 123 },
      },
    });
    await f.drain();
    expect(f.calls).toHaveLength(1);
  });
  it("answers custom callback queries through Code without an earlier automatic answer", async () => {
    const f = await fixture("total=1");
    await f.drain();
    f.flow.nodes[0].text = "callback:buy";
    f.flow.nodes[1].code =
      'tg_answer_callback_query(callback_query_id,"Готово",True)';
    f.flow.nodes[1].text = "";
    await f.repo.activate("42", f.flow);
    f.calls.splice(0);
    await f.engine.ingest("42", {
      update_id: 3,
      callback_query: {
        id: "callback-3",
        data: "buy",
        from: { id: 123 },
        message: { chat: { id: 123, type: "private" } },
      },
    });
    expect(f.calls).toHaveLength(0);
    await f.drain(10);
    expect(f.calls).toEqual([
      {
        method: "answerCallbackQuery",
        body: {
          callback_query_id: "callback-3",
          text: "Готово",
          show_alert: true,
        },
      },
    ]);
  });
  it("does not allow a project to inspect another project's list", async () => {
    const f = await fixture('list_id=create_list("Private")\ntotal=1');
    await f.drain();
    const id = (await f.repo.session(f.key))?.variables?.list_id;
    const bot = await f.repo.bot("42");
    await f.repo.db
      .prepare("UPDATE bots SET project_id=? WHERE id=?")
      .run("other-project", bot!.id);
    f.flow.nodes[1].code = `total=list_size("${id}")`;
    await f.repo.activate("42", f.flow);
    await f.engine.ingest("42", {
      update_id: 4,
      message: {
        message_id: 4,
        date: Math.floor(Date.now() / 1000),
        text: "/start",
        chat: { id: 123, type: "private" },
        from: { id: 123, first_name: "Аня" },
      },
    });
    await f.drain(10);
    expect((await f.repo.bot("42"))?.last_error).toContain("не найдены");
  });
  it("serializes shared project counters across simultaneous event executions", async () => {
    const f = await fixture("total=1");
    await f.drain();
    f.flow.nodes[0].text = "event:message";
    f.flow.nodes[1].code =
      "project.count=if(project.count==None,0,project.count)+1\nclient.total=project.count";
    f.flow.nodes[1].text = "";
    await f.repo.activate("42", f.flow);
    await Promise.all(
      [123, 456].map((id, i) =>
        f.engine.ingest("42", {
          update_id: 10 + i,
          message: {
            message_id: 10 + i,
            date: Math.floor(Date.now() / 1000),
            text: "hello",
            chat: { id, type: "private" },
            from: { id, first_name: "Test" },
          },
        }),
      ),
    );
    for (let i = 0; i < 10; i++) {
      vi.setSystemTime(Date.now() + 1500);
      await Promise.all([
        f.engine.drainOne(Date.now()),
        f.engine.drainOne(Date.now()),
      ]);
    }
    const project = await f.repo.db
      .prepare("SELECT project_id,payload FROM code_projects")
      .get();
    expect(
      f.repo.decode<{ count: number }>(
        project.payload,
        `code-project:${project.project_id}`,
      ).count,
    ).toBe(2);
    const events = await f.repo.db
      .prepare("SELECT id FROM event_sessions")
      .all();
    const totals = await Promise.all(
      events.map(async (e) => (await f.repo.session(e.id))?.variables?.total),
    );
    expect(totals.sort()).toEqual([1, 2]);
  });
  it("generates revocable one-time links without exposing their destination in storage", async () => {
    vi.stubEnv("APP_URL", "http://127.0.0.1:3001");
    const f = await fixture(
      'link=short("https://example.org/private-offer",1)\ntotal=1',
    );
    await f.drain(10);
    const url = new URL(String((await f.repo.session(f.key))?.variables?.link)),
      token = url.pathname.split("/").at(-1)!;
    expect(await openCodeLink(f.repo, token, false)).toBe(
      "https://example.org/private-offer",
    );
    const opened = await Promise.all([
      openCodeLink(f.repo, token),
      openCodeLink(f.repo, token),
    ]);
    expect(opened.filter(Boolean)).toEqual([
      "https://example.org/private-offer",
    ]);
    const row = await f.repo.db.prepare("SELECT payload FROM code_links").get();
    expect(row.payload).not.toContain("private-offer");
  });
  it("uses the project timezone for link expiration dates", async () => {
    vi.stubEnv("APP_URL", "http://127.0.0.1:3001");
    const f = await fixture('project.timezone="Europe/Berlin"\ntotal=1');
    await f.drain();
    f.flow.nodes[1].code =
      'link=short_date("https://example.org","01.01.2030","12:00")';
    await f.repo.activate("42", f.flow);
    await f.engine.ingest("42", {
      update_id: 100,
      message: {
        message_id: 100,
        date: Math.floor(Date.now() / 1000),
        text: "/start",
        chat: { id: 123, type: "private" },
      },
    });
    await f.drain();
    expect(
      (await f.repo.db.prepare("SELECT expires_at FROM code_links").get())
        .expires_at,
    ).toBe(Date.parse("2030-01-01T11:00:00Z"));
  });
});
