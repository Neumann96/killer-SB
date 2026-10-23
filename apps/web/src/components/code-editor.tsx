"use client";

import { useRef } from "react";
import type { Block } from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";

export function CodeEditor({ block }: { block: Block }) {
  const update = useEditor((state) => state.updateBlock);
  const input = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const code = block.code ?? "";
  const lines = code.split("\n").length;
  return (
    <>
      <div
        className="code-input"
        style={{
          gridTemplateColumns: `${Math.max(3, String(lines).length + 2)}ch minmax(0, 1fr)`,
        }}
      >
        <div className="code-line-numbers" aria-hidden="true">
          <pre ref={gutter}>
            {Array.from({ length: lines }, (_, index) => index + 1).join("\n")}
          </pre>
        </div>
        <textarea
          ref={input}
          aria-label="Код сообщения"
          aria-describedby="message-code-help"
          value={code}
          maxLength={32768}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          placeholder="Введите код"
          onChange={(event) => update(block.id, { code: event.target.value })}
          onScroll={(event) => {
            if (gutter.current)
              gutter.current.style.transform = `translateY(-${event.currentTarget.scrollTop}px)`;
          }}
          onKeyDown={(event) => {
            if (
              event.key !== "Tab" ||
              event.shiftKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              event.nativeEvent.isComposing
            )
              return;
            event.preventDefault();
            const { selectionStart: start, selectionEnd: end } =
              event.currentTarget;
            const next = code.slice(0, start) + "  " + code.slice(end);
            if (next.length > 32768) return;
            update(block.id, { code: next });
            requestAnimationFrame(() =>
              input.current?.setSelectionRange(start + 2, start + 2),
            );
          }}
        />
      </div>
      <p className="editor-help" id="message-code-help">
        Код сохраняется. Выполнение функций пока не подключено.
      </p>
    </>
  );
}
