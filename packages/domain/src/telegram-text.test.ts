import { describe, expect, it } from "vitest";
import {
  createBlock,
  emptyFlow,
  outputHandles,
  validateFlow,
  type Flow,
} from "./index";
import {
  applyDelta,
  assertStructure,
  diffFlows,
  reverseDelta,
} from "./collaboration";
import { continueSimulation, startSimulation } from "./simulation";
import {
  isTelegramUrl,
  isTelegramUrlTemplate,
  parseTelegramText,
  renderMessageText,
} from "./telegram-text";

function scenario(): Flow {
  const flow = emptyFlow("links", "Ссылки");
  flow.nodes.push({
    ...createBlock("message", "message", { x: 300, y: 0 }),
    text: "Привет",
  });
  flow.edges.push({
    id: "entry",
    source: flow.nodes[0].id,
    target: "message",
    sourceHandle: "next",
  });
  return flow;
}
describe("Telegram HTML", () => {
  it("parses nested formatting, entities, code, links and quotes without counting markup", () => {
    const value =
      '<b>Привет <i>мир</i></b> &amp; <a href="https://example.com/?a=1&amp;b=2">ссылка</a>\n<pre><code class="language-js">x &lt; 3</code></pre><blockquote expandable>цитата</blockquote><tg-spoiler>секрет</tg-spoiler>';
    const parsed = parseTelegramText(value, "html");
    expect(parsed.error).toBeNull();
    expect(parsed.text).toBe("Привет мир & ссылка\nx < 3цитатасекрет");
    expect(parseTelegramText("&#128512; &#x1F600; &quot;", "html").text).toBe(
      '😀 😀 "',
    );
  });
  it.each([
    "<b>не закрыт",
    "<b><i>текст</b></i>",
    '<img src="https://example.com/a.png">',
    '<a href="javascript:alert(1)">ссылка</a>',
    '<b onclick="alert(1)">текст</b>',
    '<span style="display:none">текст</span>',
    "2 < 3 & 4 > 1",
    "&nbsp;",
    '<a href="https://example.com"><a href="https://example.org">a</a></a>',
    "<code><b>код</b></code>",
    "<b><pre>код</pre></b>",
    '<a href="https://example.com/{username}">ссылка</a>',
  ])("rejects invalid/unsafe markup before publication: %s", (value) => {
    expect(parseTelegramText(value, "html").error).toBeTruthy();
    const flow = scenario();
    flow.nodes[1].text = value;
    flow.nodes[1].textFormat = "html";
    expect(validateFlow(flow).some((issue) => issue.nodeId === "message")).toBe(
      true,
    );
  });
  it("escapes variable values once, preserving literal data and legacy plain messages", () => {
    const variables = {
      first_name: "<b>A & {username}</b>",
      username: 'u"<x>',
    };
    const html = renderMessageText(
      "<b>{first_name}</b> {username}",
      "html",
      variables,
    );
    expect(parseTelegramText(html, "html").error).toBeNull();
    expect(parseTelegramText(html, "html").text).toBe(
      '<b>A & {username}</b> u"<x>',
    );
    expect(renderMessageText("{first_name}", undefined, variables)).toBe(
      variables.first_name,
    );
    expect(parseTelegramText("<b>literal</b>").text).toBe("<b>literal</b>");
  });
  it("supports canonical name, old hash marker and computed Code variables", () => {
    expect(
      renderMessageText(
        "#{name} #{first_name} {first_name} #{price * 2}",
        "html",
        { name: "<Аня>", price: 15 },
      ),
    ).toBe("&lt;Аня&gt; &lt;Аня&gt; &lt;Аня&gt; 30");
    expect(renderMessageText("#{name}", undefined, { first_name: "Аня" })).toBe(
      "Аня",
    );
    expect(() =>
      renderMessageText("#{x; dangerous()}", undefined, {}),
    ).toThrow();
    expect(
      renderMessageText(
        '#{round(#{price} / 2, 2)} #{md5("#{name}")}',
        undefined,
        { price: 15, name: "Hello world" },
      ),
    ).toBe("7.5 3e25960a79dbc69b674cd4ec67a72c62");
    expect(
      renderMessageText("Привет, #{name}", undefined, {
        name: "#{dangerous()}",
      }),
    ).toBe("Привет, #{dangerous()}");
    expect(
      renderMessageText("#{q#{test#{i}}}", undefined, {
        i: 1,
        test1: "A",
        qA: "готово",
      }),
    ).toBe("готово");
    expect(
      renderMessageText('#{concat("Ответ: #{q#{i}}", "!")}', undefined, {
        i: 2,
        q2: "данные",
      }),
    ).toBe("Ответ: данные!");
    expect(
      renderMessageText('#{concat("#{name}", "!")}', undefined, {
        name: '"); dangerous(); ("',
      }),
    ).toBe('"); dangerous(); ("!');
  });
  it("checks rendered lengths and allows tags beyond the caption/message character limit", () => {
    const flow = scenario();
    const node = flow.nodes[1];
    node.textFormat = "html";
    node.text = `<b>${"x".repeat(4096)}</b>`;
    expect(validateFlow(flow)).toEqual([]);
    node.attachment = { kind: "image", url: "https://example.com/a.png" };
    node.text = `<b>${"x".repeat(1024)}</b>`;
    expect(validateFlow(flow)).toEqual([]);
    node.text += "x";
    expect(
      validateFlow(flow).some((issue) => issue.message.includes("1024")),
    ).toBe(true);
    node.text = "<b></b>";
    node.attachment = null;
    expect(validateFlow(flow).length).toBeGreaterThan(0);
  });
});
describe("URL and transition buttons", () => {
  it.each(["#{ссылка}", "https://example.org/pay?id=#{номер}"])(
    "publishes and simulates a computed URL from preceding Code: %s",
    (url) => {
      const flow = scenario();
      flow.nodes[0].code =
        'номер = 6 + 1\nссылка = "https://example.org/pay?id=#{номер}"';
      flow.nodes[1].buttons = [
        { id: "pay", label: "Оплатить #{номер}", action: "url", url },
      ];
      expect(isTelegramUrlTemplate(url)).toBe(true);
      expect(validateFlow(flow)).toEqual([]);
      const result = startSimulation(flow);
      expect(
        result.entries.find((entry) => entry.type === "message")?.buttons,
      ).toEqual([
        {
          id: "pay",
          label: "Оплатить 7",
          action: "url",
          url: "https://example.org/pay?id=7",
        },
      ]);
    },
  );
  it.each(["#{ссылка", "#{}", "javascript:#{ссылка}"])(
    "rejects a malformed or unsafe URL template: %s",
    (url) => expect(isTelegramUrlTemplate(url)).toBe(false),
  );
  it("allows URL-only messages to finish or continue without waiting for a callback", () => {
    const flow = scenario();
    const node = flow.nodes[1];
    node.buttons = [
      { id: "site", label: "Сайт", action: "url", url: "https://example.com" },
    ];
    expect(outputHandles(node)).toEqual(["next"]);
    expect(validateFlow(flow)).toEqual([]);
    expect(startSimulation(flow).ended).toBe(true);
    const next = createBlock("action", "tag", { x: 0, y: 0 });
    flow.nodes.push(next);
    flow.edges.push({
      id: "next",
      source: node.id,
      target: next.id,
      sourceHandle: "next",
    });
    expect(startSimulation(flow).tags).toContain(next.tag);
  });
  it("requires arrows only for transition buttons and restores a type change with its removed arrow", () => {
    const before = scenario();
    const node = before.nodes[1];
    node.buttons = [
      { id: "answer", label: "Далее" },
      {
        id: "site",
        label: "Сайт",
        action: "url",
        url: "tg://resolve?domain=telegram",
      },
    ];
    expect(outputHandles(node)).toEqual(["answer"]);
    expect(
      validateFlow(before).some((issue) => issue.message.includes("Далее")),
    ).toBe(true);
    before.nodes.push(createBlock("message", "answer", { x: 0, y: 0 }));
    before.edges.push({
      id: "answer",
      source: node.id,
      target: "answer",
      sourceHandle: "answer",
    });
    const after = structuredClone(before);
    after.nodes[1].textFormat = "html";
    after.nodes[1].buttons[0] = {
      ...node.buttons[0],
      action: "url",
      url: "https://example.com",
    };
    after.edges = after.edges.filter((edge) => edge.id !== "answer");
    const delta = diffFlows(before, after);
    assertStructure(applyDelta(before, delta));
    expect(applyDelta(after, reverseDelta(delta))).toEqual(before);
    const initial = startSimulation(before);
    expect(continueSimulation(before, initial, "site")).toBe(initial);
    expect(continueSimulation(before, initial, "answer").ended).toBe(true);
  });
  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "file:///secret",
    "https://user:pass@example.com",
    "https://example.com/\npath",
    "",
  ])("rejects unsafe URL %s", (url) => {
    expect(isTelegramUrl(url)).toBe(false);
    const flow = scenario();
    flow.nodes[1].buttons = [
      { id: "url", label: "Ссылка", action: "url", url },
    ];
    expect(validateFlow(flow).length).toBeGreaterThan(0);
  });
});
