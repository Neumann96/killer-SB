import { describe, expect, it } from "vitest";
import { parseTelegramText } from "@killer-sb/domain/telegram-text";
import {
  messageFormats,
  messageFormatShortcut,
  wrapMessageSelection,
} from "./message-formatting";

const event = {
  key: "b",
  code: "KeyB",
  ctrlKey: true,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  defaultPrevented: false,
};

describe("message formatting shortcuts", () => {
  it.each([
    ["b", "и", "KeyB", false, "bold"],
    ["i", "ш", "KeyI", false, "italic"],
    ["u", "г", "KeyU", false, "underline"],
    ["x", "ч", "KeyX", true, "strike"],
    ["p", "з", "KeyP", true, "spoiler"],
    ["m", "ь", "KeyM", true, "code"],
    ["(", "(", "Digit9", true, "quote"],
    ["k", "л", "KeyK", false, "link"],
  ])(
    "recognizes %s in EN/RU with Ctrl/Cmd and key fallback",
    (en, ru, code, shiftKey, action) => {
      for (const key of [en, ru, ru.toUpperCase()]) {
        for (const physical of [code, ""]) {
          expect(
            messageFormatShortcut({ ...event, key, code: physical, shiftKey }),
          ).toBe(action);
          expect(
            messageFormatShortcut({
              ...event,
              key,
              code: physical,
              shiftKey,
              ctrlKey: false,
              metaKey: true,
            }),
          ).toBe(action);
        }
      }
    },
  );
  it.each([
    { ctrlKey: false },
    { altKey: true },
    { isComposing: true },
    { defaultPrevented: true },
    { shiftKey: true },
    { key: "z", code: "KeyZ" },
    { key: "x", code: "KeyX" },
    { key: "b", code: "KeyA" },
  ])("leaves unrelated shortcuts/composition untouched: %j", (patch) => {
    expect(messageFormatShortcut({ ...event, ...patch })).toBeNull();
  });
});

describe("formatting text selections", () => {
  it("enables HTML atomically, escapes literal markup and preserves the selected text", () => {
    const source = "<start> Том & Джерри > конец";
    const start = source.indexOf("Том");
    const end = source.indexOf(" >");
    const result = wrapMessageSelection(
      source,
      "plain",
      { start, end },
      "<b>",
      "</b>",
    )!;
    expect(result.text).toBe(
      "&lt;start&gt; <b>Том &amp; Джерри</b> &gt; конец",
    );
    expect(result.textFormat).toBe("html");
    expect(
      result.text.slice(result.selection.start, result.selection.end),
    ).toBe("Том &amp; Джерри");
    expect(parseTelegramText(result.text, "html")).toMatchObject({
      text: source,
      error: null,
    });
    const undone = wrapMessageSelection(
      result.text,
      "html",
      result.selection,
      "<b>",
      "</b>",
    )!;
    expect(undone.text).toBe("&lt;start&gt; Том &amp; Джерри &gt; конец");
  });
  it.each(Object.values(messageFormats))(
    "formats and toggles $tag without double escaping",
    ({ tag }) => {
      const before = `<${tag}>`,
        after = `</${tag}>`;
      const result = wrapMessageSelection(
        "A &amp; B",
        "html",
        { start: 0, end: 9 },
        before,
        after,
      )!;
      expect(result.text).toBe(`${before}A &amp; B${after}`);
      expect(parseTelegramText(result.text, "html")).toMatchObject({
        text: "A & B",
        error: null,
      });
      const toggled = wrapMessageSelection(
        result.text,
        "html",
        result.selection,
        before,
        after,
      )!;
      expect(toggled.text).toBe("A &amp; B");
      expect(toggled.selection).toEqual({ start: 0, end: 9 });
    },
  );
  it("can toggle tags included in the selection and preserve nested formatting", () => {
    const source = "<b><i>Привет</i></b> мир";
    const result = wrapMessageSelection(
      source,
      "html",
      { start: 0, end: source.indexOf(" мир") },
      "<b>",
      "</b>",
    )!;
    expect(result.text).toBe("<i>Привет</i> мир");
    expect(result.selection).toEqual({ start: 0, end: "<i>Привет</i>".length });
  });
  it("provides selected placeholder text at a caret and keeps surrounding text", () => {
    const result = wrapMessageSelection(
      "До После",
      undefined,
      { start: 3, end: 3 },
      "<i>",
      "</i>",
    )!;
    expect(result.text).toBe("До <i>текст</i>После");
    expect(result.selection).toEqual({ start: 6, end: 11 });
  });
  it("does not strip unrelated tag pairs from multiple formatted runs", () => {
    const source = "<b>one</b> <b>two</b>";
    for (const selection of [
      { start: 0, end: source.length },
      { start: 3, end: source.length - 4 },
    ]) {
      const result = wrapMessageSelection(
        source,
        "html",
        selection,
        "<b>",
        "</b>",
      )!;
      expect(parseTelegramText(result.text, "html")).toMatchObject({
        text: "one two",
        error: null,
      });
    }
  });
  it("supports a link with escaped text, retaining source offsets after plain conversion", () => {
    const result = wrapMessageSelection(
      "& сайт <",
      "plain",
      { start: 2, end: 6 },
      '<a href="https://example.com">',
      "</a>",
      "Ссылка",
      false,
    )!;
    expect(result.text).toBe(
      '&amp; <a href="https://example.com">сайт</a> &lt;',
    );
    expect(
      result.text.slice(result.selection.start, result.selection.end),
    ).toBe("сайт");
  });
  it("rejects output exceeding the source limit and accepts a maximum plain message", () => {
    expect(
      wrapMessageSelection(
        "a".repeat(32768),
        "html",
        { start: 0, end: 1 },
        "<b>",
        "</b>",
      ),
    ).toBeNull();
    const result = wrapMessageSelection(
      "&".repeat(4096),
      "plain",
      { start: 0, end: 4096 },
      "<b>",
      "</b>",
    )!;
    expect(parseTelegramText(result.text, "html")).toMatchObject({
      text: "&".repeat(4096),
      error: null,
    });
  });
});
