"use client";

import { useRef, useState } from "react";
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Code2,
  Link,
  Quote,
  EyeOff,
  Type,
} from "lucide-react";
import type { Block } from "@killer-sb/domain";
import {
  escapeTelegramHtml,
  isTelegramUrl,
  parseTelegramText,
} from "@killer-sb/domain/telegram-text";
import { useEditor } from "@/lib/editor-store";
import { TelegramText } from "./telegram-text";

const formats = [
  { label: "Жирный", icon: Bold, tag: "b" },
  { label: "Курсив", icon: Italic, tag: "i" },
  { label: "Подчёркнутый", icon: Underline, tag: "u" },
  { label: "Зачёркнутый", icon: Strikethrough, tag: "s" },
  { label: "Спойлер", icon: EyeOff, tag: "tg-spoiler" },
  { label: "Код", icon: Code2, tag: "code" },
  { label: "Цитата", icon: Quote, tag: "blockquote" },
];
export function MessageEditor({ block }: { block: Block }) {
  const update = useEditor((state) => state.updateBlock);
  const input = useRef<HTMLTextAreaElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  const html = block.textFormat === "html";
  const content = parseTelegramText(block.text, block.textFormat);
  const limit = block.attachment ? 1024 : 4096;
  const rawLimit = html ? 32768 : limit;
  const error =
    content.error ??
    (content.text.length > limit
      ? `Максимум ${limit} символов после форматирования.`
      : null);
  function rememberSelection() {
    if (input.current)
      selection.current = {
        start: input.current.selectionStart,
        end: input.current.selectionEnd,
      };
  }
  function insert(before: string, after = "", placeholder = "") {
    const { start, end } = selection.current;
    const selected = block.text.slice(start, end) || placeholder;
    const text =
      block.text.slice(0, start) +
      before +
      selected +
      after +
      block.text.slice(end);
    if (text.length > rawLimit) return;
    update(block.id, { text });
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(
        start + before.length,
        start + before.length + selected.length,
      );
      selection.current = {
        start: start + before.length,
        end: start + before.length + selected.length,
      };
    });
  }
  return (
    <>
      <div className="message-input">
        <textarea
          ref={input}
          aria-label="Текст сообщения"
          rows={7}
          maxLength={rawLimit}
          value={block.text}
          placeholder="Введите текст сообщения"
          onSelect={rememberSelection}
          onChange={(event) => {
            update(block.id, { text: event.target.value });
            rememberSelection();
          }}
          aria-invalid={Boolean(error)}
        />
        <div className="message-input-footer">
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            disabled={block.text.length + 12 > rawLimit}
            onClick={() => insert("{first_name}")}
          >
            <Type size={13} />
            Вставить имя
          </button>
          <button
            type="button"
            className={`html-mode-toggle${html ? " active" : ""}`}
            aria-pressed={html}
            aria-label="HTML-форматирование"
            onClick={() => {
              setLinkOpen(false);
              update(block.id, { textFormat: html ? "plain" : "html" });
            }}
          >
            HTML
          </button>
          <span>
            {content.text.length} / {limit}
          </span>
        </div>
      </div>
      {html && (
        <>
          <div
            className="message-format-toolbar"
            role="toolbar"
            aria-label="Форматирование текста"
          >
            {formats.map(({ label, icon: Icon, tag }) => (
              <button
                key={tag}
                type="button"
                title={label}
                aria-label={label}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insert(`<${tag}>`, `</${tag}>`, "текст")}
              >
                <Icon size={16} />
              </button>
            ))}
            <button
              type="button"
              title="Вставить ссылку в текст"
              aria-label="Вставить ссылку в текст"
              aria-expanded={linkOpen}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                rememberSelection();
                setLinkOpen(!linkOpen);
              }}
            >
              <Link size={16} />
            </button>
          </div>
          {linkOpen && (
            <div className="message-link-editor">
              <label htmlFor="message-inline-url">Адрес ссылки</label>
              <input
                id="message-inline-url"
                value={url}
                placeholder="https://example.com"
                onChange={(event) => setUrl(event.target.value)}
              />
              <button
                type="button"
                className="button"
                disabled={!isTelegramUrl(url.trim())}
                onClick={() => {
                  insert(
                    `<a href="${escapeTelegramHtml(url.trim())}">`,
                    "</a>",
                    "Ссылка",
                  );
                  setLinkOpen(false);
                  setUrl("");
                }}
              >
                Вставить
              </button>
            </div>
          )}
          {error ? (
            <p className="message-format-error" role="alert">
              {error}
            </p>
          ) : (
            <details className="message-preview">
              <summary>Предпросмотр</summary>
              <div>
                <TelegramText text={block.text} format="html" interactive />
              </div>
            </details>
          )}
        </>
      )}
      {!html && error && (
        <p className="message-format-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
