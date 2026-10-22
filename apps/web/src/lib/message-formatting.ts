import type { TextFormat } from "@killer-sb/domain/telegram-text";
import {
  escapeTelegramHtml,
  parseTelegramText,
} from "@killer-sb/domain/telegram-text";

export const messageFormats = {
  bold: { label: "Жирный", tag: "b", shortcut: "B" },
  italic: { label: "Курсив", tag: "i", shortcut: "I" },
  underline: { label: "Подчёркнутый", tag: "u", shortcut: "U" },
  strike: { label: "Зачёркнутый", tag: "s", shortcut: "Shift+X" },
  spoiler: { label: "Спойлер", tag: "tg-spoiler", shortcut: "Shift+P" },
  code: { label: "Код", tag: "code", shortcut: "Shift+M" },
  quote: { label: "Цитата", tag: "blockquote", shortcut: "Shift+9" },
} as const;
export type MessageFormat = keyof typeof messageFormats;
type FormatKey = Pick<
  KeyboardEvent,
  | "key"
  | "code"
  | "ctrlKey"
  | "metaKey"
  | "altKey"
  | "shiftKey"
  | "isComposing"
  | "defaultPrevented"
>;
const fallbackCodes: Record<string, string> = {
  b: "KeyB",
  и: "KeyB",
  i: "KeyI",
  ш: "KeyI",
  u: "KeyU",
  г: "KeyU",
  x: "KeyX",
  ч: "KeyX",
  p: "KeyP",
  з: "KeyP",
  m: "KeyM",
  ь: "KeyM",
  k: "KeyK",
  л: "KeyK",
  "9": "Digit9",
  "(": "Digit9",
};
const basicShortcuts: Partial<Record<string, MessageFormat | "link">> = {
  KeyB: "bold",
  KeyI: "italic",
  KeyU: "underline",
  KeyK: "link",
};
const shiftedShortcuts: Partial<Record<string, MessageFormat>> = {
  KeyX: "strike",
  KeyP: "spoiler",
  KeyM: "code",
  Digit9: "quote",
};

export function messageFormatShortcut(
  event: FormatKey,
): MessageFormat | "link" | null {
  if (
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.isComposing ||
    event.defaultPrevented
  )
    return null;
  const code = event.code || fallbackCodes[event.key.toLowerCase()];
  return (event.shiftKey ? shiftedShortcuts : basicShortcuts)[code] ?? null;
}

export type TextSelection = { start: number; end: number };

/** Escape plain text once, mapping the selection to the HTML source offsets. */
export function wrapMessageSelection(
  source: string,
  format: TextFormat | undefined,
  selection: TextSelection,
  before: string,
  after: string,
  placeholder = "текст",
  toggle = true,
) {
  const start = Math.max(0, Math.min(selection.start, source.length));
  const end = Math.max(start, Math.min(selection.end, source.length));
  const html = format === "html";
  const prefix = html
    ? source.slice(0, start)
    : escapeTelegramHtml(source.slice(0, start));
  const selected = html
    ? source.slice(start, end)
    : escapeTelegramHtml(source.slice(start, end));
  const suffix = html
    ? source.slice(end)
    : escapeTelegramHtml(source.slice(end));
  let text: string;
  let nextSelection: TextSelection;
  const fragment = html && toggle ? parseTelegramText(selected, "html") : null;
  if (
    fragment &&
    !fragment.error &&
    prefix.endsWith(before) &&
    suffix.startsWith(after)
  ) {
    text =
      prefix.slice(0, -before.length) + selected + suffix.slice(after.length);
    nextSelection = {
      start: prefix.length - before.length,
      end: prefix.length - before.length + selected.length,
    };
  } else if (
    fragment &&
    !fragment.error &&
    fragment.nodes.length === 1 &&
    typeof fragment.nodes[0] !== "string" &&
    before === `<${fragment.nodes[0].tag}>` &&
    selected.startsWith(before) &&
    selected.endsWith(after) &&
    selected.length >= before.length + after.length
  ) {
    const unwrapped = selected.slice(before.length, -after.length);
    text = prefix + unwrapped + suffix;
    nextSelection = {
      start: prefix.length,
      end: prefix.length + unwrapped.length,
    };
  } else {
    const value = selected || placeholder;
    text = prefix + before + value + after + suffix;
    nextSelection = {
      start: prefix.length + before.length,
      end: prefix.length + before.length + value.length,
    };
  }
  if (text.length > 32768) return null;
  return { text, textFormat: "html" as const, selection: nextSelection };
}
