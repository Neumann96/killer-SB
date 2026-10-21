import { beforeEach, describe, expect, it } from "vitest";
import { demoFlow, nextBlock, readWorkspace } from "@killer-sb/domain";
import { serializeWorkspace, useEditor } from "./editor-store";
import { checkLocal } from "./server-http";
beforeEach(() =>
  useEditor.setState({
    flow: structuredClone(demoFlow),
    publication: null,
    sheets: [
      { id: demoFlow.id, flow: structuredClone(demoFlow), publication: null },
    ],
    activeSheetId: demoFlow.id,
    history: [],
    future: [],
    groupKey: null,
    groupTime: 0,
  }),
);
describe("sheets and migration", () => {
  it("keeps an existing diagram and publication while migrating the old format", () => {
    const result = readWorkspace({
      schemaVersion: 1,
      flow: demoFlow,
      publication: null,
    });
    expect(result.sheets[0].flow).toEqual(demoFlow);
    expect(result.activeSheetId).toBe(demoFlow.id);
  });
  it("isolates edits across sheets and serializes the current sheet before switching", () => {
    useEditor.getState().updateBlock("welcome", { text: "Сохранённая правка" });
    useEditor.getState().createSheet("Новый лист");
    expect(useEditor.getState().flow.nodes).toHaveLength(1);
    expect(useEditor.getState().flow.title).toBe("Новый лист");
    useEditor.getState().switchSheet(demoFlow.id);
    expect(useEditor.getState().flow.nodes[1].text).toBe("Сохранённая правка");
    const loaded = readWorkspace(serializeWorkspace(useEditor.getState()));
    expect(loaded.sheets).toHaveLength(2);
    expect(loaded.sheets[0].flow.nodes[1].text).toBe("Сохранённая правка");
  });
  it("inserts a new message without detaching the existing following branch", () => {
    const id = useEditor.getState().addBlock("message", undefined, "courses");
    const flow = useEditor.getState().flow;
    expect(nextBlock(flow, "courses")?.id).toBe(id);
    expect(nextBlock(flow, id)?.id).toBe("delay");
    useEditor.getState().undo();
    expect(useEditor.getState().flow).toEqual(demoFlow);
  });
});
describe("local API boundary", () => {
  it("permits the app origin and rejects cross-site mutation and DNS rebinding hosts", () => {
    expect(() =>
      checkLocal(
        new Request("http://localhost:3000/api/bots", {
          headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
        }),
        true,
      ),
    ).not.toThrow();
    const request = (host: string, origin: string) =>
      new Request(`http://${host}/api/bots`, {
        method: "POST",
        headers: { host, origin },
      });
    expect(() =>
      checkLocal(request("127.0.0.1:3000", "http://127.0.0.1:3000"), true),
    ).not.toThrow();
    expect(() =>
      checkLocal(request("127.0.0.1:3000", "https://evil.example"), true),
    ).toThrow();
    expect(() =>
      checkLocal(request("evil.example", "http://evil.example"), true),
    ).toThrow();
  });
});
