"use client";

import { useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { kindLabels, outputHandles, type Block } from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";
import { defaultAccents, IconButton } from "./ui";
import { kindIcons } from "./flow-canvas";

function Transition({
  block,
  handle,
  label,
}: {
  block: Block;
  handle: string;
  label: string;
}) {
  const nodes = useEditor((state) => state.flow.nodes);
  const edge = useEditor((state) =>
    state.flow.edges.find(
      (edge) => edge.source === block.id && edge.sourceHandle === handle,
    ),
  );
  return (
    <div className="transition-field">
      <label htmlFor={`target-${handle}`}>{label}</label>
      <div className="select-wrap">
        <select
          id={`target-${handle}`}
          value={edge?.target ?? ""}
          onChange={(event) => {
            if (event.target.value)
              useEditor
                .getState()
                .connect(block.id, event.target.value, handle);
            else if (edge) useEditor.getState().disconnect([edge.id]);
          }}
        >
          <option value="">
            {block.kind === "start" || handle !== "next"
              ? "Выберите блок…"
              : "Завершить ветку"}
          </option>
          {nodes
            .filter((node) => node.id !== block.id && node.kind !== "start")
            .map((node) => (
              <option key={node.id} value={node.id}>
                {node.title}
              </option>
            ))}
        </select>
        <ChevronDown size={14} />
      </div>
      <button
        className="text-button"
        onClick={() =>
          edge
            ? useEditor.getState().select(edge.target)
            : useEditor
                .getState()
                .addBlock("message", undefined, block.id, handle)
        }
      >
        {edge ? "Открыть следующий блок" : "Создать следующий блок"}
        <ArrowRight size={13} />
      </button>
    </div>
  );
}

export function Inspector() {
  const block = useEditor((state) =>
    state.flow.nodes.find((node) => node.id === state.selectedId),
  );
  const update = useEditor((state) => state.updateBlock);
  const [tab, setTab] = useState<"content" | "transitions">("content");
  if (!block)
    return (
      <aside className="inspector inspector-empty">
        <div className="empty-inspector-art">
          <span />
          <span />
          <span />
        </div>
        <h2>Всё начинается с блока</h2>
        <p>
          Выберите блок на схеме, чтобы изменить сообщение или настроить
          следующий шаг.
        </p>
        <span className="small-shortcut">⌘ / Ctrl + Z — отменить действие</span>
      </aside>
    );
  const Icon = kindIcons[block.kind];
  const accent = block.accent ?? defaultAccents[block.kind];
  return (
    <aside className="inspector" key={block.id}>
      <div className="inspector-header">
        <span>НАСТРОЙКИ БЛОКА</span>
        <IconButton
          label="Закрыть настройки блока"
          onClick={() => useEditor.getState().select(null)}
        >
          <X size={16} />
        </IconButton>
      </div>
      <div className="inspector-title">
        <span className={`block-icon large accent-${accent}`}>
          <Icon size={20} />
        </span>
        <div>
          <h2>{block.title}</h2>
          <p>
            {kindLabels[block.kind]}
            <span className="middle-dot">·</span>Telegram
          </p>
        </div>
      </div>
      <div className="inspector-tabs">
        <button
          className={tab === "content" ? "active" : ""}
          onClick={() => setTab("content")}
        >
          Содержимое
        </button>
        <button
          className={tab === "transitions" ? "active" : ""}
          onClick={() => setTab("transitions")}
        >
          Переходы<span>{outputHandles(block).length}</span>
        </button>
      </div>
      <div className="inspector-scroll">
        {tab === "content" ? (
          <>
            <div className="field">
              <label htmlFor="block-title">Название блока</label>
              <input
                id="block-title"
                maxLength={100}
                value={block.title}
                onChange={(event) =>
                  update(block.id, { title: event.target.value })
                }
              />
            </div>
            {block.kind === "start" && (
              <div className="field">
                <label htmlFor="start-command">Команда входа</label>
                <input
                  id="start-command"
                  value={block.text}
                  maxLength={100}
                  onChange={(event) =>
                    update(block.id, { text: event.target.value })
                  }
                />
                <p className="field-hint">
                  Начало пути после команды пользователя.
                </p>
              </div>
            )}
            {block.kind === "message" && (
              <>
                <div className="field">
                  <label htmlFor="message-text">
                    Текст сообщения
                    <span className="field-optional">Telegram</span>
                  </label>
                  <div className="message-input">
                    <textarea
                      id="message-text"
                      maxLength={4096}
                      value={block.text}
                      placeholder="Напишите сообщение…"
                      onChange={(event) =>
                        update(block.id, { text: event.target.value })
                      }
                    />
                    <div className="message-input-footer">
                      <button
                        title="Вставить имя подписчика"
                        onClick={() =>
                          update(block.id, {
                            text: `${block.text}{first_name}`.slice(0, 4096),
                          })
                        }
                      >
                        <span>{"{ }"}</span>Переменная
                      </button>
                      <span>{block.text.length} / 4096</span>
                    </div>
                  </div>
                </div>
                <div className="field buttons-field">
                  <label>
                    Кнопки
                    <span className="count-badge">{block.buttons.length}</span>
                  </label>
                  {block.buttons.map((button, index) => (
                    <div className="button-editor" key={button.id}>
                      <span className="button-number">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <input
                        aria-label={`Текст кнопки ${index + 1}`}
                        maxLength={64}
                        value={button.label}
                        onChange={(event) =>
                          update(block.id, {
                            buttons: block.buttons.map((item) =>
                              item.id === button.id
                                ? { ...item, label: event.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                      <IconButton
                        label={`Удалить кнопку ${index + 1}`}
                        onClick={() =>
                          update(block.id, {
                            buttons: block.buttons.filter(
                              (item) => item.id !== button.id,
                            ),
                          })
                        }
                      >
                        <X size={13} />
                      </IconButton>
                    </div>
                  ))}
                  <button
                    className="add-button-row"
                    disabled={block.buttons.length >= 8}
                    onClick={() =>
                      update(block.id, {
                        buttons: [
                          ...block.buttons,
                          { id: crypto.randomUUID(), label: "Новая кнопка" },
                        ],
                      })
                    }
                  >
                    <Plus size={14} />
                    Добавить кнопку
                  </button>
                  <p className="field-hint">
                    У каждой кнопки свой переход на схеме.
                  </p>
                </div>
              </>
            )}
            {block.kind === "delay" && (
              <div className="field">
                <label htmlFor="delay-minutes">Продолжительность</label>
                <div className="input-unit">
                  <input
                    id="delay-minutes"
                    type="number"
                    min={1}
                    max={10080}
                    value={block.delayMinutes}
                    onChange={(event) =>
                      update(block.id, {
                        delayMinutes: Math.max(
                          1,
                          Math.min(10080, Number(event.target.value) || 1),
                        ),
                      })
                    }
                  />
                  <span>минут</span>
                </div>
                <p className="field-hint">
                  Следующий блок выполнится после паузы. В тесте ожидание можно
                  пропустить.
                </p>
              </div>
            )}
            {(block.kind === "action" || block.kind === "condition") && (
              <div className="field">
                <label htmlFor="block-tag">
                  {block.kind === "action"
                    ? "Добавить метку"
                    : "Проверить наличие метки"}
                </label>
                <input
                  id="block-tag"
                  maxLength={80}
                  value={block.tag}
                  onChange={(event) =>
                    update(block.id, { tag: event.target.value })
                  }
                />
                <p className="field-hint">
                  {block.kind === "action"
                    ? "Метка помогает собрать аудиторию по интересу."
                    : "Путь разделится на ветки «Да» и «Нет»."}
                </p>
              </div>
            )}
            <div className="field accent-field">
              <label>
                Акцент блока<span className="field-optional">На схеме</span>
              </label>
              <div className="accent-swatches">
                {(["rose", "violet", "mint", "amber", "slate"] as const).map(
                  (color) => (
                    <button
                      className={`accent-swatch swatch-${color} ${accent === color ? "active" : ""}`}
                      aria-label={`Акцент: ${{ rose: "розовый", violet: "лиловый", mint: "мятный", amber: "янтарный", slate: "графитовый" }[color]}`}
                      aria-pressed={accent === color}
                      key={color}
                      onClick={() => update(block.id, { accent: color })}
                    >
                      {accent === color && <Check size={12} />}
                    </button>
                  ),
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="panel-note">
              <ArrowRight size={16} />
              <p>
                Выберите следующий блок для каждого выхода или соедините точки
                на схеме.
              </p>
            </div>
            {outputHandles(block).map((handle) => (
              <Transition
                key={handle}
                block={block}
                handle={handle}
                label={
                  handle === "next"
                    ? "Следующий шаг"
                    : handle === "yes"
                      ? "Если метка есть"
                      : handle === "no"
                        ? "Если метки нет"
                        : (block.buttons.find((button) => button.id === handle)
                            ?.label ?? handle)
                }
              />
            ))}
          </>
        )}
      </div>
      <div className="inspector-footer">
        <button
          className="button button-subtle"
          disabled={block.kind === "start"}
          onClick={() => useEditor.getState().duplicate(block.id)}
        >
          <Copy size={14} />
          Копировать
        </button>
        <IconButton
          label="Удалить выбранный блок"
          disabled={block.kind === "start"}
          onClick={() => useEditor.getState().remove(block.id)}
        >
          <Trash2 size={16} />
        </IconButton>
      </div>
    </aside>
  );
}
