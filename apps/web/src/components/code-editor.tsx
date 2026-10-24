"use client";

import { useRef } from "react";
import type { Block } from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";
import { validateCode } from "@killer-sb/domain/code";
import { codeFunctionHelp } from "@killer-sb/domain/code-functions";
import { telegramFunctionDefinitions } from "@killer-sb/domain/telegram-functions";
import { nativeFunctionHelp } from "@killer-sb/domain/code-native-functions";

export function CodeEditor({ block }: { block: Block }) {
  const update = useEditor((state) => state.updateBlock);
  const input = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const code = block.code ?? "";
  const lines = code.split("\n").length;
  const error = code.trim() ? validateCode(code) : null;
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
        Код выполняется перед сообщением. Переменные вставляются как {"#{name}"}
        .
      </p>
      {error && (
        <p className="editor-help" role="status">
          {error}
        </p>
      )}
      <details className="editor-help code-reference">
        <summary>Функции и примеры</summary>
        <pre>
          {
            'total = round(1500 * 0.9, 2)\nif (total > 1000) {\n  discount = "10%"\n}\n\n/* В сообщении: #{name}, к оплате #{total} */'
          }
        </pre>
        <p>
          Переменные сохраняются для следующего блока. Часовой пояс: UTC;
          задайте timezone = &quot;Europe/Berlin&quot; или другой IANA-пояс.
          Локальный тест выполняет расчёты; внешние функции проверяются при
          запуске бота.
        </p>
        {[
          ...new Set(
            [...codeFunctionHelp, ...nativeFunctionHelp].map((f) => f.group),
          ),
        ].map((group) => (
          <details key={group}>
            <summary>{group}</summary>
            {[...codeFunctionHelp, ...nativeFunctionHelp]
              .filter((f) => f.group === group)
              .map((f) => (
                <p key={f.name}>
                  <code>{f.signature}</code>
                </p>
              ))}
          </details>
        ))}
        <details>
          <summary>Telegram API</summary>
          <p>
            Вызовы используют подключённого бота. Права на канал и настройки
            BotFather проверяет Telegram. Ответ доступен как
            answer[&quot;result&quot;].
          </p>
          <p>
            Дополнительные методы принимают словарь параметров Telegram:{" "}
            <code>{'tg_api("getChat", {"chat_id": platform_id})'}</code>.
            События задаются в условии старта, например{" "}
            <code>event:chat_join_request</code> или <code>callback:buy</code>;
            исходный объект доступен в <code>tg_request</code>.
          </p>
          {telegramFunctionDefinitions.map((f) => (
            <p key={f.name}>
              <code>
                {f.name}({f.args.join(", ")})
              </code>
            </p>
          ))}
        </details>
      </details>
    </>
  );
}
