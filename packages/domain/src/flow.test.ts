import { describe, expect, it } from "vitest";
import {
  createBlock,
  buttonStyles,
  demoFlow,
  flowSchema,
  nextBlock,
  publishFlow,
  validateFlow,
  type Flow,
} from "./index";
import { continueSimulation, startSimulation } from "./simulation";

describe("publication boundary", () => {
  it.each(buttonStyles)(
    "preserves Telegram button style %s through JSON/publication/simulation",
    (style) => {
      const flow = structuredClone(demoFlow);
      flow.nodes[1].buttons[0].style = style;
      const restored = flowSchema.parse(JSON.parse(JSON.stringify(flow)));
      expect(restored.nodes[1].buttons[0].style).toBe(style);
      expect(restored.nodes[1].buttons[1]).not.toHaveProperty("style");
      expect(validateFlow(restored)).toEqual([]);
      expect(publishFlow(restored, null).flow.nodes[1].buttons[0].style).toBe(
        style,
      );
      expect(
        startSimulation(restored).entries.find(
          (entry) => entry.nodeId === "welcome",
        )?.buttons?.[0].style,
      ).toBe(style);
    },
  );
  it.each(["default", "yellow", "#ffffff"])(
    "rejects unsupported button color %s",
    (style) => {
      const source = JSON.parse(JSON.stringify(demoFlow));
      source.nodes[1].buttons[0].style = style;
      expect(flowSchema.safeParse(source).success).toBe(false);
    },
  );
  it("accepts media-only messages and rejects oversized captions and non-HTTPS media", () => {
    const flow = structuredClone(demoFlow);
    const node = flow.nodes[1];
    node.text = "";
    node.attachment = { kind: "video", url: "https://example.com/video.mp4" };
    expect(validateFlow(flow)).toEqual([]);
    node.text = "x".repeat(5000);
    expect(validateFlow(flow)).toEqual([]);
    node.text += "x";
    expect(
      validateFlow(flow).some((issue) => issue.message.includes("5000")),
    ).toBe(true);
    node.text = "";
    node.attachment.url = "file:///private/video.mp4";
    expect(
      validateFlow(flow).some((issue) => issue.message.includes("HTTPS")),
    ).toBe(true);
  });
  it("accepts the complete demo and follows button IDs independently of labels", () => {
    const flow = structuredClone(demoFlow);
    flow.nodes.find((node) => node.id === "welcome")!.buttons[0].label =
      "Другая подпись";
    expect(validateFlow(flow)).toEqual([]);
    expect(nextBlock(flow, "welcome", "courses")?.id).toBe("courses");
    expect(nextBlock(flow, "welcome", "price")?.id).toBe("price");
  });
  it("rejects an unconnected button before creating a publication", () => {
    const flow = structuredClone(demoFlow);
    flow.edges = flow.edges.filter((edge) => edge.id !== "e-price");
    expect(validateFlow(flow).some((issue) => issue.nodeId === "welcome")).toBe(
      true,
    );
    expect(() => publishFlow(flow, null)).toThrow();
    expect(
      validateFlow(flow).some((issue) =>
        issue.message.includes("кнопку «Узнать стоимость»"),
      ),
    ).toBe(true);
  });
  it("rejects dangling targets and ambiguous outputs", () => {
    const flow = structuredClone(demoFlow);
    flow.edges.push({
      id: "ambiguous",
      source: "welcome",
      target: "price",
      sourceHandle: "courses",
    });
    flow.edges.push({
      id: "missing",
      source: "price",
      target: "deleted",
      sourceHandle: "next",
    });
    expect(validateFlow(flow).map((issue) => issue.message)).toEqual(
      expect.arrayContaining([
        "У одного выхода может быть только один следующий блок.",
        "Есть переход к удалённому блоку.",
      ]),
    );
  });
  it("keeps a detached immutable snapshot when the draft changes", () => {
    const flow = structuredClone(demoFlow);
    const first = publishFlow(flow, null, new Date("2026-10-21T10:00:00Z"));
    flow.nodes[1].text = "Новый черновик";
    const second = publishFlow(flow, first, new Date("2026-10-21T11:00:00Z"));
    expect(first.flow.nodes[1].text).not.toBe("Новый черновик");
    expect(second.number).toBe(2);
    expect(first.number).toBe(1);
  });
});

describe("local simulation", () => {
  it("keeps computed names and variables in message and button previews", () => {
    const flow = structuredClone(demoFlow);
    flow.nodes[1].code = 'name="Мария"\ntotal=9';
    flow.nodes[1].text = "#{name}: #{total}";
    flow.nodes[1].buttons[0].label = "Продолжить #{total}";
    const result = startSimulation(flow);
    const entry = result.entries.find((e) => e.nodeId === flow.nodes[1].id);
    expect(entry?.text).toBe("Мария: 9");
    expect(entry?.buttons?.[0].label).toBe("Продолжить 9");
    expect(result.variables?.name).toBe("Мария");
  });
  it("pauses at buttons and delay, then applies the tag once", () => {
    const first = startSimulation(demoFlow);
    expect(first.waiting).toEqual({ nodeId: "welcome", kind: "buttons" });
    const second = continueSimulation(demoFlow, first, "courses");
    expect(second.waiting).toEqual({ nodeId: "delay", kind: "delay" });
    const final = continueSimulation(demoFlow, second);
    expect(final.ended).toBe(true);
    expect(final.tags).toEqual(["интерес к обучению"]);
    expect(first.tags).toEqual([]);
    expect(continueSimulation(demoFlow, final)).toBe(final);
  });
  it("follows the other button without entering the delay", () => {
    const final = continueSimulation(
      demoFlow,
      startSimulation(demoFlow),
      "price",
    );
    expect(final.ended).toBe(true);
    expect(final.entries.some((entry) => entry.nodeId === "delay")).toBe(false);
    expect(final.entries.some((entry) => entry.nodeId === "price")).toBe(true);
  });
  it("evaluates the condition against the current run tags", () => {
    const condition = createBlock("condition", "condition", { x: 0, y: 0 });
    const flow: Flow = {
      ...structuredClone(demoFlow),
      nodes: [
        createBlock("start", "start", { x: 0, y: 0 }),
        condition,
        createBlock("message", "yes", { x: 0, y: 0 }),
        createBlock("message", "no", { x: 0, y: 0 }),
      ],
      edges: [
        { id: "s", source: "start", target: "condition", sourceHandle: "next" },
        { id: "y", source: "condition", target: "yes", sourceHandle: "yes" },
        { id: "n", source: "condition", target: "no", sourceHandle: "no" },
      ],
    };
    const result = startSimulation(flow);
    expect(result.entries.some((entry) => entry.nodeId === "no")).toBe(true);
    expect(result.entries.some((entry) => entry.nodeId === "yes")).toBe(false);
  });
  it("bounds cycles instead of locking the browser", () => {
    const flow = structuredClone(demoFlow);
    flow.nodes.find((node) => node.id === "welcome")!.buttons = [];
    flow.edges = [
      { id: "s", source: "start", target: "welcome", sourceHandle: "next" },
      {
        id: "loop",
        source: "welcome",
        target: "welcome",
        sourceHandle: "next",
      },
    ];
    const result = startSimulation(flow);
    expect(result.ended).toBe(true);
    expect(result.steps).toBeLessThanOrEqual(40);
    expect(result.entries.at(-1)?.text).toContain("Проверьте цикл");
  });
});
