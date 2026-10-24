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
        Код выполняется перед сообщением. В расчётах пишите имя переменной, в
        тексте — {"#{name}"}.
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
            'price = 1500\nquantity = 2\ntotal = price * quantity\nstatus = if(total >= 3000, "Скидка 10%", "Без скидки")\nif (total >= 3000) {\n  total = round(total * 0.9, 2)\n}\n\n/* В сообщении: #{name}, к оплате #{total} */'
          }
        </pre>
        <p>
          Строки — в одинарных или двойных кавычках. Комментарии —{" "}
          <code>{"/* комментарий */"}</code>. Новая строка разделяет команды;
          аргументы функций, массивы и словари можно переносить. Условия:{" "}
          <code>{"if (условие) { … } else { … }"}</code> или{" "}
          <code>if(условие, да, нет)</code>.
        </p>
        <p>
          <code>client.name</code> — переменная клиента,{" "}
          <code>project.currency</code> — общая переменная проекта. Удаление:{" "}
          <code>{'variable = ""'}</code>. Вложенные имена:{" "}
          <code>{"#{q#{i}}"}</code>. Для объединения текста используйте{" "}
          <code>concat(...)</code>; числовые строки в расчётах становятся
          числами.
        </p>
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
