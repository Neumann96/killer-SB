import { describe, expect, it } from "vitest";
import { demoFlow, publishFlow, validateFlow } from "./index";
import { startSimulation } from "./simulation";
import {
  matchesStartTrigger,
  normalizeStartInput,
  parseStartTriggers,
} from "./start-triggers";

describe("start alternatives", () => {
  it("ignores empty alternatives, trims and deduplicates while keeping order", () => {
    expect(
      parseStartTriggers(" ; /lesson ; promo; ; /lesson;Привет ; "),
    ).toEqual(["/lesson", "promo", "Привет"]);
    expect(parseStartTriggers(" ; ; ")).toEqual([]);
  });

  it.each([
    ["/start", "/start", true],
    ["/start", "/start any_campaign", true],
    ["/lesson; /help; promo", " /lesson@my_bot ", true],
    ["/lesson; /help; promo", "/help", true],
    ["/lesson; /help; promo", "promo", true],
    ["/lesson; /help; promo", "/start promo", true],
    ["/lesson; /help; promo", "/start@my_bot promo", true],
    [" /start first ; /start second ; ", "/start second", true],
    ["Привет; Нужна помощь", "Нужна помощь", true],
    ["promo", "/start  promo", true],
    ["/lesson; promo", "/start", false],
    ["/lesson; promo", "/start another", false],
    ["promo", "/start promo_extra", false],
    ["promo", "promo_extra", false],
    ["promo", "PROMO", false],
    ["/lesson", "/lesson extra", false],
    ["; ;", "anything", false],
    ["/start; /stop", "/stop@my_bot", false],
    ["/start; promo", "", false],
  ])("matches %j against %j → %s", (config, input, expected) => {
    expect(matchesStartTrigger(config, input)).toBe(expected);
  });

  it("only strips a complete command mention", () => {
    expect(normalizeStartInput(" /start@my_bot promo ")).toBe("/start promo");
    expect(normalizeStartInput("hello@my_bot")).toBe("hello@my_bot");
    expect(normalizeStartInput("/start@my_bot! promo")).toBe(
      "/start@my_bot! promo",
    );
  });

  it("publishes alternatives unchanged and rejects an empty list or reserved stop", () => {
    const flow = structuredClone(demoFlow);
    const start = flow.nodes.find((node) => node.kind === "start")!;
    start.text = "/lesson; promo; /start campaign";
    expect(validateFlow(flow)).toEqual([]);
    expect(publishFlow(flow, null).flow.nodes[0].text).toBe(start.text);
    start.text = " ; ; ";
    expect(validateFlow(flow)).toContainEqual(
      expect.objectContaining({
        nodeId: start.id,
        message: expect.stringContaining("команду входа"),
      }),
    );
    start.text = "/lesson; /stop@my_bot";
    expect(() => publishFlow(flow, null)).toThrow("/stop");
  });

  it("uses the same match in simulation and shows the actual selected alternative", () => {
    const flow = structuredClone(demoFlow);
    flow.nodes[0].text = "/lesson; promo; /start campaign";
    for (const input of [
      "/lesson",
      "promo",
      "/start promo",
      "/start campaign",
    ]) {
      const state = startSimulation(flow, input);
      expect(state.waiting?.nodeId).toBe("welcome");
      expect(state.entries[0].text).toBe(`Старт по условию ${input}`);
    }
    expect(startSimulation(flow).entries[0].text).toBe(
      "Старт по условию /lesson",
    );
    const rejected = startSimulation(flow, "/start other");
    expect(rejected.steps).toBe(0);
    expect(rejected.entries.some((entry) => entry.type === "message")).toBe(
      false,
    );
    expect(rejected.ended).toBe(true);
  });
});
