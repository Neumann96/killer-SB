// Telegram message HTML is a small markup language, not arbitrary browser HTML.
// Parse once for validation, character counts and safe React previews.
import { type CodeVariables, type CodeOptions } from "./code";
import { renderCodeTemplate, readCodeMarker } from "./code-template";
export type TextFormat = "plain" | "html";
export type TelegramTextNode =
  | string
  | {
      tag: string;
      attributes: Record<string, string>;
      children: TelegramTextNode[];
    };
export function isTelegramUrl(value: string): boolean {
  try {
    if (/[\s\u0000-\u001f\u007f]/u.test(value)) return false;
    const url = new URL(value);
    return (
      ["http:", "https:", "tg:"].includes(url.protocol) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export function escapeTelegramHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
/** Templates are checked structurally here, then as a complete URL after rendering. */
export function isTelegramUrlTemplate(value: string): boolean {
  if (!value.includes("#{")) return isTelegramUrl(value);
  try {
    let sample = "",
      cursor = 0;
    for (
      let start = value.indexOf("#{");
      start >= 0;
      start = value.indexOf("#{", cursor)
    ) {
      const marker = readCodeMarker(value, start);
      if (!marker.body.trim()) return false;
      if (start === 0 && marker.end === value.length) return true;
      sample += value.slice(cursor, start) + "flowbot.example";
      cursor = marker.end;
    }
    return isTelegramUrl(sample + value.slice(cursor));
  } catch {
    return false;
  }
}
export function renderMessageText(
  text: string,
  format: TextFormat | undefined,
  variables: CodeVariables,
  options: CodeOptions = {},
): string {
  return renderCodeTemplate(
    text,
    variables,
    options,
    format === "html" ? escapeTelegramHtml : (value) => value,
  );
}
function decode(value: string): string {
  return value.replace(/&([^;\s]*);?|[<>]/g, (entity) => {
    const named: Record<string, string> = {
      "&lt;": "<",
      "&gt;": ">",
      "&amp;": "&",
      "&quot;": '"',
    };
    if (named[entity]) return named[entity];
    if (/^&#(?:\d+|x[\da-f]+);$/i.test(entity)) {
      const number =
        entity[2].toLowerCase() === "x"
          ? parseInt(entity.slice(3, -1), 16)
          : Number(entity.slice(2, -1));
      if (
        number > 0 &&
        number <= 0x10ffff &&
        !(number >= 0xd800 && number <= 0xdfff)
      )
        return String.fromCodePoint(number);
    }
    throw Error(
      `Экранируйте ${entity}: используйте &lt;, &gt;, &amp; или &quot;.`,
    );
  });
}
const simple = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "ins",
  "s",
  "strike",
  "del",
  "tg-spoiler",
  "pre",
]);
export function parseTelegramText(
  text: string,
  format?: TextFormat,
): {
  nodes: TelegramTextNode[];
  text: string;
  error: string | null;
} {
  if (format !== "html") return { nodes: [text], text, error: null };
  const nodes: TelegramTextNode[] = [];
  const stack: Exclude<TelegramTextNode, string>[] = [];
  let plain = "",
    cursor = 0;
  const current = () => stack.at(-1)?.children ?? nodes;
  try {
    const token = /<\/?[a-z][^>]*>/gi;
    for (let match; (match = token.exec(text));) {
      const chunk = decode(text.slice(cursor, match.index));
      if (chunk) {
        current().push(chunk);
        plain += chunk;
      }
      cursor = token.lastIndex;
      const closing = /^<\//.test(match[0]);
      const parts = /^<\/?([a-z][a-z0-9-]*)([\s\S]*?)>$/i.exec(match[0])!;
      const tag = parts[1].toLowerCase();
      let remainder = parts[2];
      if (closing) {
        if (remainder.trim() || stack.at(-1)?.tag !== tag)
          throw Error(`Нарушен порядок закрытия </${tag}>.`);
        stack.pop();
        continue;
      }
      const attributes: Record<string, string> = {};
      while (remainder.trim()) {
        const attribute =
          /^\s+([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/.exec(remainder);
        if (!attribute)
          throw Error(
            `Проверьте атрибуты <${tag}>: значения нужны в кавычках.`,
          );
        const key = attribute[1].toLowerCase();
        if (Object.hasOwn(attributes, key))
          throw Error(`Повторяется атрибут ${key}.`);
        attributes[key] = decode(attribute[2] ?? attribute[3] ?? "");
        remainder = remainder.slice(attribute[0].length);
      }
      const keys = Object.keys(attributes);
      const valid = simple.has(tag)
        ? keys.length === 0
        : tag === "a"
          ? keys.length === 1 && isTelegramUrl(attributes.href ?? "")
          : tag === "span"
            ? keys.length === 1 && attributes.class === "tg-spoiler"
            : tag === "code"
              ? keys.length === 0 ||
                (keys.length === 1 &&
                  /^language-[\w+-]+$/.test(attributes.class ?? "") &&
                  stack.at(-1)?.tag === "pre")
              : tag === "blockquote"
                ? keys.length === 0 ||
                  (keys.length === 1 && attributes.expandable === "")
                : tag === "tg-emoji"
                  ? keys.length === 1 &&
                    /^\d+$/.test(attributes["emoji-id"] ?? "")
                  : tag === "tg-time"
                    ? keys.every((key) => ["unix", "format"].includes(key)) &&
                      /^\d+$/.test(attributes.unix ?? "") &&
                      (!attributes.format ||
                        /^[wDdTtr]+$/.test(attributes.format))
                    : false;
      if (!valid)
        throw Error(
          `Тег <${tag}> или его атрибуты не поддерживаются Telegram.`,
        );
      if (
        Object.values(attributes).some((value) =>
          /#\{|\{(?:first_name|username)\}/.test(value),
        )
      )
        throw Error(
          "Переменные имени и username можно вставлять в текст, но не в атрибуты HTML.",
        );
      if (stack.length >= 32) throw Error("Слишком много вложенных тегов.");
      if (tag === "a" && stack.some((node) => node.tag === "a"))
        throw Error("Ссылки нельзя вкладывать друг в друга.");
      if (
        tag === "blockquote" &&
        stack.some((node) => node.tag === "blockquote")
      )
        throw Error("Цитаты нельзя вкладывать друг в друга.");
      if (
        stack.some((node) => node.tag === "code" || node.tag === "pre") &&
        !(tag === "code" && stack.at(-1)?.tag === "pre")
      )
        throw Error(
          "Внутри code/pre нельзя использовать другое форматирование.",
        );
      if (
        (tag === "code" || tag === "pre") &&
        stack.some((node) => !["pre", "blockquote"].includes(node.tag))
      )
        throw Error("Код нельзя сочетать с другим форматированием.");
      const node = { tag, attributes, children: [] as TelegramTextNode[] };
      current().push(node);
      stack.push(node);
    }
    const end = decode(text.slice(cursor));
    if (end) {
      current().push(end);
      plain += end;
    }
    if (stack.length) throw Error(`Закройте тег <${stack.at(-1)!.tag}>.`);
    return { nodes, text: plain, error: null };
  } catch (error) {
    return { nodes: [text], text, error: (error as Error).message };
  }
}
