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
} from "lucide-react";
import { type Flow } from "@killer-sb/domain";
import {
  continueSimulation,
  startSimulation,
} from "@killer-sb/domain/simulation";
import { Dialog } from "./ui";

export function Simulator({
  flow,
  onClose,
}: {
  flow: Flow;
  onClose: () => void;
}) {
  const [state, setState] = useState(() => startSimulation(flow));
  const conversation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    conversation.current?.scrollTo({
      top: conversation.current.scrollHeight,
      behavior: "smooth",
    });
  }, [state]);
  const waitingNode = flow.nodes.find(
    (node) => node.id === state.waiting?.nodeId,
  );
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
                      {entry.text}
                      <span className="chat-meta">
                        12:00 <CheckCheck size={13} />
                      </span>
                    </div>
                    {entry.nodeId === state.waiting?.nodeId &&
                      state.waiting?.kind === "buttons" && (
                        <div className="chat-buttons">
                          {waitingNode?.buttons.map((button) => (
                            <button
                              key={button.id}
                              onClick={() =>
                                setState((current) =>
                                  continueSimulation(flow, current, button.id),
                                )
                              }
                            >
                              {button.label}
                              <ArrowRight size={14} />
                            </button>
                          ))}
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
                Тестовая ветка завершена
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
          <button
            className="button"
            onClick={() => setState(startSimulation(flow))}
          >
            <RotateCcw size={15} />
            Начать заново
          </button>
        </aside>
      </div>
    </Dialog>
  );
}
