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
import {
  messageFormats,
  messageFormatShortcut,
  wrapMessageSelection,
  type MessageFormat,
  type TextSelection,
} from "@/lib/message-formatting";
import { TelegramText } from "./telegram-text";

const formats = [
  { action: "bold", icon: Bold },
  { action: "italic", icon: Italic },
  { action: "underline", icon: Underline },
  { action: "strike", icon: Strikethrough },
  { action: "spoiler", icon: EyeOff },
  { action: "code", icon: Code2 },
  { action: "quote", icon: Quote },
] satisfies { action: MessageFormat; icon: typeof Bold }[];
export function MessageEditor({ block }: { block: Block }) {
  const update = useEditor((state) => state.updateBlock);
  const input = useRef<HTMLTextAreaElement>(null);
  const selection = useRef({ start: 0, end: 0 });
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  const linkInput = useRef<HTMLInputElement>(null);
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
    restoreSelection({
      start: start + before.length,
      end: start + before.length + selected.length,
    });
  }
  function restoreSelection(next: TextSelection) {
    selection.current = next;
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.start, next.end);
    });
  }
  function applyFormat(action: MessageFormat) {
    const { tag } = messageFormats[action];
    const result = wrapMessageSelection(
      block.text,
      block.textFormat,
      selection.current,
      `<${tag}>`,
      `</${tag}>`,
    );
    if (!result) return;
    update(block.id, { text: result.text, textFormat: result.textFormat });
    restoreSelection(result.selection);
  }
  function openLink() {
    rememberSelection();
    setLinkOpen(true);
    requestAnimationFrame(() => linkInput.current?.focus());
  }
  function insertLink() {
    if (!isTelegramUrl(url.trim())) return;
    const result = wrapMessageSelection(
      block.text,
      block.textFormat,
      selection.current,
      `<a href="${escapeTelegramHtml(url.trim())}">`,
      "</a>",
      "Ссылка",
      false,
    );
    if (!result) return;
    update(block.id, { text: result.text, textFormat: result.textFormat });
    setLinkOpen(false);
    setUrl("");
    restoreSelection(result.selection);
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
          onKeyDown={(event) => {
            const action = messageFormatShortcut({
              key: event.key,
              code: event.code,
              ctrlKey: event.ctrlKey,
              metaKey: event.metaKey,
              altKey: event.altKey,
              shiftKey: event.shiftKey,
              isComposing: event.nativeEvent.isComposing,
              defaultPrevented: event.defaultPrevented,
            });
            if (
              !action ||
              event.currentTarget.readOnly ||
              event.currentTarget.matches(":disabled")
            )
              return;
            event.preventDefault();
            if (event.repeat) return;
            if (action === "link") openLink();
            else {
              rememberSelection();
              applyFormat(action);
            }
          }}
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
            {formats.map(({ action, icon: Icon }) => (
              <button
                key={action}
                type="button"
                title={`${messageFormats[action].label} (Ctrl+${messageFormats[action].shortcut} / ⌘+${messageFormats[action].shortcut})`}
                aria-label={messageFormats[action].label}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyFormat(action)}
              >
                <Icon size={16} />
              </button>
            ))}
            <button
              type="button"
              title="Вставить ссылку в текст (Ctrl+K / ⌘+K)"
              aria-label="Вставить ссылку в текст"
              aria-expanded={linkOpen}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (linkOpen) setLinkOpen(false);
                else openLink();
              }}
            >
              <Link size={16} />
            </button>
          </div>
        </>
      )}
      {linkOpen && (
        <div
          className="message-link-editor"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setLinkOpen(false);
              restoreSelection(selection.current);
            } else if (
              event.key === "Enter" &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              insertLink();
            }
          }}
        >
          <label htmlFor="message-inline-url">Адрес ссылки</label>
          <input
            ref={linkInput}
            id="message-inline-url"
            value={url}
            placeholder="https://example.com"
            onChange={(event) => setUrl(event.target.value)}
          />
          <button
            type="button"
            className="button"
            disabled={!isTelegramUrl(url.trim())}
            onClick={insertLink}
          >
            Вставить
          </button>
        </div>
      )}
      {html && (
        <>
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
