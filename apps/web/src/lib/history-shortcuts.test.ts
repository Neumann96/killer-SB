import { describe, expect, it } from "vitest";
import { historyShortcut } from "./history-shortcuts";

const event = {
  key: "z",
  code: "KeyZ",
  ctrlKey: true,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  defaultPrevented: false,
};
const canvas = { textField: false, blockEditor: false, modalOpen: false };
describe("history keyboard shortcuts", () => {
  it.each([
    ["z", "KeyZ"],
    ["Z", "KeyZ"],
    ["я", "KeyZ"],
    ["Я", "KeyZ"],
    ["я", ""],
    ["z", "KeyW"],
  ])("undoes and redoes with key=%s, code=%s", (key, code) => {
    expect(historyShortcut({ ...event, key, code }, canvas)).toBe("undo");
    expect(
      historyShortcut({ ...event, key, code, shiftKey: true }, canvas),
    ).toBe("redo");
  });
  it("supports Cmd+Z and Windows Ctrl+Y in either layout", () => {
    expect(
      historyShortcut({ ...event, ctrlKey: false, metaKey: true }, canvas),
    ).toBe("undo");
    expect(historyShortcut({ ...event, key: "н", code: "KeyY" }, canvas)).toBe(
      "redo",
    );
  });
  it("uses shared history in block inputs and leaves other forms to native undo", () => {
    expect(
      historyShortcut(event, { ...canvas, textField: true, blockEditor: true }),
    ).toBe("undo");
    expect(historyShortcut(event, { ...canvas, textField: true })).toBeNull();
    expect(historyShortcut(event, { ...canvas, modalOpen: true })).toBeNull();
  });
  it.each([
    { ctrlKey: false },
    { altKey: true },
    { isComposing: true },
    { defaultPrevented: true },
    { key: "a", code: "KeyA" },
  ])("ignores typing/composition/reserved events: %j", (patch) => {
    expect(historyShortcut({ ...event, ...patch }, canvas)).toBeNull();
  });
});
