import { beforeEach, describe, expect, it } from "vitest";
import { demoFlow } from "@killer-sb/domain";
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
