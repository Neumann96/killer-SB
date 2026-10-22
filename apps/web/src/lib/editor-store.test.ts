import { beforeEach, describe, expect, it } from "vitest";
import { createBlock, demoFlow, type BlockKind } from "@killer-sb/domain";
import { useEditor, serializeWorkspace } from "./editor-store";

beforeEach(() =>
  useEditor.setState({
    flow: structuredClone(demoFlow),
    sheets: [
      { id: demoFlow.id, flow: structuredClone(demoFlow), publication: null },
    ],
    activeSheetId: demoFlow.id,
    publication: null,
    selectedId: "welcome",
    history: [],
    future: [],
    groupKey: null,
    groupTime: 0,
    ready: true,
    saveStatus: "saved",
    storageMessage: null,
  }),
);

describe("editor transactions", () => {
  it.each<BlockKind>(["start", "message", "condition", "delay", "action"])(
    "copies %s from hover without opening or changing the current selection",
    (kind) => {
      const original = createBlock(kind, "copy-source", { x: 100, y: 200 });
      useEditor.setState({
        flow: {
          ...useEditor.getState().flow,
          nodes: [...useEditor.getState().flow.nodes, original],
        },
        selectedId: null,
      });
      const before = structuredClone(useEditor.getState().flow);
      useEditor.getState().duplicate(original.id, { select: false });
      const state = useEditor.getState();
      const copy = state.flow.nodes.at(-1)!;
      expect(copy.kind).toBe(kind);
      expect(copy.id).not.toBe(original.id);
      expect(copy.text).toBe(original.text);
      expect(state.selectedId).toBeNull();
      expect(state.flow.edges).toEqual(before.edges);
      useEditor.getState().undo();
      expect(useEditor.getState().flow).toEqual(before);
      useEditor.getState().redo();
      expect(useEditor.getState().flow.nodes.at(-1)?.id).toBe(copy.id);
    },
  );
  it("adds/deletes extra starts but preserves the last and never inserts a start on an edge", () => {
    const id = useEditor.getState().addBlock("start", { x: 0, y: 700 });
    expect(
      useEditor.getState().flow.nodes.filter((node) => node.kind === "start"),
    ).toHaveLength(2);
    useEditor.getState().remove("start");
    expect(
      useEditor.getState().flow.nodes.some((node) => node.id === "start"),
    ).toBe(false);
    useEditor.getState().remove(id);
    expect(useEditor.getState().flow.nodes.some((node) => node.id === id)).toBe(
      true,
    );
    useEditor.getState().undo();
    expect(
      useEditor.getState().flow.nodes.some((node) => node.id === "start"),
    ).toBe(true);
    expect(useEditor.getState().addBlock("start", undefined, "welcome")).toBe(
      "",
    );
  });
  it("deletes a block together with edges and restores both with undo", () => {
    useEditor.getState().remove("courses");
    expect(
      useEditor.getState().flow.nodes.some((node) => node.id === "courses"),
    ).toBe(false);
    expect(
      useEditor
        .getState()
        .flow.edges.some(
          (edge) => edge.source === "courses" || edge.target === "courses",
        ),
    ).toBe(false);
    useEditor.getState().undo();
    expect(useEditor.getState().flow).toEqual(demoFlow);
    useEditor.getState().redo();
    expect(useEditor.getState().flow.nodes).toHaveLength(5);
  });
  it("removes a deleted button and its transition as one undoable change", () => {
    const buttons = useEditor
      .getState()
      .flow.nodes.find((node) => node.id === "welcome")!.buttons;
    useEditor
      .getState()
      .updateBlock("welcome", { buttons: buttons.slice(0, 1) });
    expect(
      useEditor.getState().flow.edges.some((edge) => edge.id === "e-price"),
    ).toBe(false);
    useEditor.getState().undo();
    expect(useEditor.getState().flow).toEqual(demoFlow);
  });
  it("groups consecutive typing while leaving redo deterministic", () => {
    useEditor.getState().updateBlock("welcome", { text: "А" });
    useEditor.getState().updateBlock("welcome", { text: "АБ" });
    expect(useEditor.getState().history).toHaveLength(1);
    useEditor.getState().undo();
    expect(useEditor.getState().flow.nodes[1].text).toEqual(
      demoFlow.nodes[1].text,
    );
    useEditor.getState().redo();
    expect(useEditor.getState().flow.nodes[1].text).toBe("АБ");
  });
  it("duplicates content without accidentally sharing block or button objects", () => {
    useEditor.getState().duplicate("welcome");
    const copyId = useEditor.getState().selectedId!;
    expect(copyId).not.toBe("welcome");
    useEditor
      .getState()
      .updateBlock(copyId, { text: "Копия изменена", buttons: [] });
    expect(useEditor.getState().flow.nodes[1]).toEqual(demoFlow.nodes[1]);
  });
  it("protects the start block and preserves the published version through undo", () => {
    useEditor.getState().remove("start");
    expect(useEditor.getState().flow).toEqual(demoFlow);
    const publication = useEditor.getState().publish();
    useEditor
      .getState()
      .updateBlock("welcome", { text: "Изменённый черновик" });
    expect(useEditor.getState().publication?.flow.nodes[1].text).toEqual(
      demoFlow.nodes[1].text,
    );
    useEditor.getState().undo();
    expect(useEditor.getState().publication).toBe(publication);
  });
  it("replaces a single output without creating ambiguous routes", () => {
    useEditor.getState().connect("welcome", "price", "courses");
    const edges = useEditor
      .getState()
      .flow.edges.filter(
        (edge) => edge.source === "welcome" && edge.sourceHandle === "courses",
      );
    expect(edges).toHaveLength(1);
    expect(edges[0].target).toBe("price");
    useEditor.getState().undo();
    expect(useEditor.getState().flow).toEqual(demoFlow);
  });
});
