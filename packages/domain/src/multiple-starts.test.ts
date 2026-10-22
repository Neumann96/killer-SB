import { describe, expect, it } from "vitest";
import {
  createBlock,
  demoFlow,
  findStartBlock,
  publishFlow,
  validateFlow,
} from "./index";
import { assertStructure } from "./collaboration";
import { startSimulation } from "./simulation";

function multipleStarts() {
  const flow = structuredClone(demoFlow);
  const start = {
    ...createBlock("start", "promo-start", { x: 0, y: 600 }),
    text: "/lesson; promo",
    title: "Промо",
  };
  const message = {
    ...createBlock("message", "promo-message", { x: 400, y: 600 }),
    text: "Промо-ветка",
  };
  flow.nodes.push(start, message);
  flow.edges.push({
    id: "promo-edge",
    source: start.id,
    target: message.id,
    sourceHandle: "next",
  });
  return flow;
}

describe("multiple start blocks", () => {
  it("publishes independent branches and checks reachability from every start", () => {
    const flow = multipleStarts();
    expect(validateFlow(flow)).toEqual([]);
    expect(() => assertStructure(flow)).not.toThrow();
    expect(
      publishFlow(flow, null).flow.nodes.filter(
        (node) => node.kind === "start",
      ),
    ).toHaveLength(2);
    flow.edges = flow.edges.filter((edge) => edge.id !== "promo-edge");
    expect(validateFlow(flow)).toContainEqual(
      expect.objectContaining({
        nodeId: "promo-message",
        message: expect.stringContaining("не связан"),
      }),
    );
    expect(validateFlow(flow)).toContainEqual(
      expect.objectContaining({
        nodeId: "promo-start",
        message: expect.stringContaining("соедините"),
      }),
    );
  });

  it.each([false, true])(
    "routes specific entries ahead of generic /start regardless of order (reverse=%s)",
    (reverse) => {
      const flow = multipleStarts();
      if (reverse) flow.nodes.reverse();
      for (const input of ["/lesson@my_bot", "promo", "/start promo"]) {
        expect(findStartBlock(flow.nodes, input)?.id).toBe("promo-start");
        const state = startSimulation(flow, input);
        expect(
          state.entries
            .filter((entry) => entry.type === "message")
            .map((entry) => entry.nodeId),
        ).toEqual(["promo-message"]);
      }
      expect(findStartBlock(flow.nodes, "/start other")?.id).toBe("start");
      expect(findStartBlock(flow.nodes, "/start")?.id).toBe("start");
      expect(findStartBlock(flow.nodes, "/stop")).toBeUndefined();
      expect(findStartBlock(flow.nodes, "/unknown")).toBeUndefined();
    },
  );

  it.each(["/start@my_bot", "promo", "/start promo", "/lesson@my_bot"])(
    "rejects an overlapping entry %s and never silently chooses in an ambiguous draft",
    (text) => {
      const flow = multipleStarts();
      flow.nodes.push({
        ...createBlock("start", "duplicate-start", { x: 0, y: 900 }),
        text,
      });
      flow.edges.push({
        id: "duplicate-edge",
        source: "duplicate-start",
        target: "welcome",
        sourceHandle: "next",
      });
      expect(validateFlow(flow)).toContainEqual(
        expect.objectContaining({
          nodeId: "duplicate-start",
          message: expect.stringContaining("уже задано"),
        }),
      );
      expect(() => publishFlow(flow, null)).toThrow("уже задано");
      expect(findStartBlock(flow.nodes, text)).toBeUndefined();
      expect(startSimulation(flow, text).steps).toBe(0);
    },
  );

  it("requires one remaining start and still forbids connections into starts", () => {
    const flow = multipleStarts();
    flow.nodes = flow.nodes.filter((node) => node.kind !== "start");
    flow.edges = flow.edges.filter(
      (edge) => !["start", "promo-start"].includes(edge.source),
    );
    expect(() => assertStructure(flow)).toThrow("STRUCTURE");
    expect(validateFlow(flow)).toContainEqual({
      message: "Добавьте хотя бы один стартовый блок.",
    });
    const connected = multipleStarts();
    connected.edges.push({
      id: "illegal",
      source: "promo-message",
      target: "start",
      sourceHandle: "next",
    });
    expect(() => assertStructure(connected)).toThrow("STRUCTURE");
  });
});
