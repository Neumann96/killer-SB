"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCheck,
  Clock3,
  Paperclip,
  RotateCcw,
  Send,
  Tag,
  Link,
} from "lucide-react";
import { parseStartTriggers, type Flow } from "@killer-sb/domain";
import {
  continueSimulation,
  startSimulation,
} from "@killer-sb/domain/simulation";
import { Dialog } from "./ui";
import { TelegramText } from "./telegram-text";
import { isTelegramUrl } from "@killer-sb/domain/telegram-text";

export function Simulator({
  flow,
  onClose,
}: {
  flow: Flow;
  onClose: () => void;
}) {
  const [startInput, setStartInput] = useState(
    () =>
      parseStartTriggers(
        flow.nodes.find((node) => node.kind === "start")?.text ?? "",
      )[0] ?? "",
  );
  const [state, setState] = useState(() => startSimulation(flow, startInput));
  const conversation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    conversation.current?.scrollTo({
      top: conversation.current.scrollHeight,
      behavior: "smooth",
    });
  }, [state]);
  return (
    <Dialog
      title="Тест сценария"
      className="simulator-dialog"
      onClose={onClose}
    >
      <div className="simulator-layout">
        <div className="test-phone">
          <div className="phone-header">
            <span className="telegram-avatar">
              <Send size={20} />
            </span>
            <div>
              <strong>Ваш Telegram-бот</strong>
              <small>Предпросмотр сообщений</small>
            </div>
            <span className="online-dot" />
          </div>
          <div className="conversation" ref={conversation}>
            {state.entries.map((entry, index) => (
              <div className={`chat-entry chat-${entry.type}`} key={index}>
                {entry.type === "message" ? (
                  <>
                    <div className="chat-bubble">
                      {entry.attachment && (
                        <a
                          className="chat-media-link"
                          href={entry.attachment.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Paperclip size={16} />
                          {
                            {
                              image: "Фото",
                              video: "Видео",
                              audio: "Аудио",
                              file: "Файл",
                            }[entry.attachment.kind]
                          }
                          <ArrowRight size={13} />
                        </a>
                      )}
                      <TelegramText
                        text={entry.text}
                        format={entry.textFormat}
                        interactive
                      />
                      <span className="chat-meta">
                        12:00 <CheckCheck size={13} />
                      </span>
                    </div>
                    {Boolean(entry.buttons?.length) && (
                      <div className="chat-buttons">
                        {entry.buttons?.map((button) =>
                          button.action === "url" ? (
                            isTelegramUrl(button.url?.trim() ?? "") ? (
                              <a
                                key={button.id}
                                data-button-style={button.style}
                                href={button.url!.trim()}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {button.label}
                                <Link size={14} />
                              </a>
                            ) : (
                              <button
                                key={button.id}
                                data-button-style={button.style}
                                disabled
                              >
                                {button.label}
                                <Link size={14} />
                              </button>
                            )
                          ) : (
                            <button
                              disabled={
                                entry.nodeId !== state.waiting?.nodeId ||
                                state.waiting?.kind !== "buttons"
                              }
                              key={button.id}
                              data-button-style={button.style}
                              onClick={() =>
                                setState((current) =>
                                  continueSimulation(flow, current, button.id),
                                )
                              }
                            >
                              {button.label}
                              <ArrowRight size={14} />
                            </button>
                          ),
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <span>{entry.text}</span>
                )}
              </div>
            ))}
          </div>
          <div className="phone-footer">
            {state.waiting?.kind === "delay" ? (
              <button
                className="button button-dark"
                onClick={() =>
                  setState((current) => continueSimulation(flow, current))
                }
              >
                <Clock3 size={15} />
                Пропустить ожидание
              </button>
            ) : state.ended ? (
              <span>
                <CheckCheck size={15} />
                {state.steps
                  ? "Тестовая ветка завершена"
                  : "Воронка не запущена"}
              </span>
            ) : (
              <span>Выберите кнопку в сообщении</span>
            )}
          </div>
        </div>
        <aside className="test-details">
          <span className="eyebrow">ПРОВЕРКА ПУТИ</span>
          <h3>
            Пройдите воронку
            <br />
            как подписчик
          </h3>
          <p>
            Тест выполняется здесь, без отправки в Telegram. Задержку можно
            пропустить.
          </p>
          <form
            className="test-start"
            onSubmit={(event) => {
              event.preventDefault();
              setState(startSimulation(flow, startInput));
            }}
          >
            <label className="editor-label" htmlFor="test-start-command">
              Команда или тег для теста
            </label>
            <input
              id="test-start-command"
              value={startInput}
              maxLength={2048}
              onChange={(event) => setStartInput(event.target.value)}
            />
            <button className="button" type="submit">
              <RotateCcw size={15} />
              Начать заново
            </button>
          </form>
          <div className="test-stat">
            <span>Пройдено блоков</span>
            <strong>{state.steps}</strong>
          </div>
          <div className="test-tags">
            <span>
              <Tag size={14} />
              Метки подписчика
            </span>
            {state.tags.length ? (
              state.tags.map((tag) => (
                <span className="tag-value" key={tag}>
                  {tag}
                </span>
              ))
            ) : (
              <small>Пока нет меток</small>
            )}
          </div>
        </aside>
      </div>
    </Dialog>
  );
}
