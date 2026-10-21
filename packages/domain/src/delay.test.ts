import { describe, expect, it } from "vitest";
import {
  blockSchema,
  createBlock,
  delayDurationMs,
  delaySchema,
  formatDelay,
  getDelay,
  publishFlow,
  readWorkspace,
  demoFlow,
  type DelayUnit,
} from "./index";
import { continueSimulation, startSimulation } from "./simulation";

describe("delay units", () => {
  it("preserves the duration of legacy minute-only drafts and publications", () => {
    const flow = structuredClone(demoFlow);
    const delay = flow.nodes.find((node) => node.kind === "delay")!;
    expect(getDelay(blockSchema.parse(delay))).toEqual({ value: 30, unit: "minutes" });
    expect(delayDurationMs(delay)).toBe(1800000);
    const workspace = readWorkspace({ schemaVersion: 1, flow, publication: publishFlow(flow, 1) });
    expect(delayDurationMs(workspace.sheets[0].publication!.flow.nodes.find((node) => node.kind === "delay")!)).toBe(1800000);
  });

  it.each<[DelayUnit, number, string]>([
    ["seconds", 2000, "2 секунды"],
    ["minutes", 120000, "2 минуты"],
    ["hours", 7200000, "2 часа"],
    ["days", 172800000, "2 дня"],
  ])("persists and displays %s consistently in the graph and simulation", (unit, milliseconds, label) => {
    const flow = structuredClone(demoFlow);
    const delay = flow.nodes.find((node) => node.kind === "delay")!;
    delay.delay = { value: 2, unit };
    // Explicit units take precedence over the legacy minute-only field.
    expect(delayDurationMs(delay)).toBe(milliseconds);
    expect(formatDelay(delay)).toBe(label);
    const publication = publishFlow(flow, 1);
    const saved = readWorkspace(JSON.parse(JSON.stringify({
      schemaVersion: 2, activeSheetId: flow.id,
      sheets: [{ id: flow.id, flow, publication }],
    })));
    const restored = saved.sheets[0].publication!.flow;
    expect(getDelay(restored.nodes.find((node) => node.kind === "delay")!)).toEqual({ value: 2, unit });
    const paused = continueSimulation(restored, startSimulation(restored), "courses");
    expect(paused.entries.some((entry) => entry.text === `Пауза ${label}`)).toBe(true);
  });

  it("validates whole values and keeps the existing seven-day maximum across units", () => {
    for (const delay of [
      { value: 1, unit: "seconds" }, { value: 604800, unit: "seconds" },
      { value: 10080, unit: "minutes" }, { value: 168, unit: "hours" }, { value: 7, unit: "days" },
    ]) expect(delaySchema.safeParse(delay).success).toBe(true);
    for (const delay of [
      { value: 0, unit: "seconds" }, { value: 1.5, unit: "hours" },
      { value: 604801, unit: "seconds" }, { value: 10081, unit: "minutes" },
      { value: 169, unit: "hours" }, { value: 8, unit: "days" }, { value: 1, unit: "weeks" },
    ]) expect(delaySchema.safeParse(delay).success).toBe(false);
    const block = createBlock("delay", "delay", { x: 0, y: 0 });
    block.delay = { value: 1, unit: "seconds" };
    expect(formatDelay(block)).toBe("1 секунда");
    block.delay = { value: 11, unit: "hours" };
    expect(formatDelay(block)).toBe("11 часов");
  });
});
