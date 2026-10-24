"use client";

import { ArrowRight, Check, Link, X } from "lucide-react";
import {
  buttonStyles,
  buttonStyleLabels,
  type Block,
  type FlowButton,
} from "@killer-sb/domain";
import { isTelegramUrlTemplate } from "@killer-sb/domain/telegram-text";
import { useEditor } from "@/lib/editor-store";
import { IconButton } from "./ui";

export function ButtonEditor({
  block,
  button,
  index,
}: {
  block: Block;
  button: FlowButton;
  index: number;
}) {
  const update = useEditor((state) => state.updateBlock);
  const target = useEditor((state) => {
    const edge = state.flow.edges.find(
      (edge) => edge.source === block.id && edge.sourceHandle === button.id,
    );
    return state.flow.nodes.find((node) => node.id === edge?.target)?.title;
  });
  function patch(patch: Partial<FlowButton>) {
    update(block.id, {
      buttons: block.buttons.map((item) =>
        item.id === button.id ? { ...item, ...patch } : item,
      ),
    });
  }
  const isUrl = button.action === "url";
  const invalid = isUrl && !isTelegramUrlTemplate(button.url?.trim() ?? "");
  return (
    <div className="button-settings">
      <div className="button-editor">
        <span className="button-position" aria-hidden="true">
          {index + 1}
        </span>
        <input
          aria-label={`Текст кнопки ${index + 1}`}
          maxLength={64}
          value={button.label}
          onChange={(event) => patch({ label: event.target.value })}
        />
        <IconButton
          label={`Удалить кнопку ${index + 1}`}
          onClick={() =>
            update(block.id, {
              buttons: block.buttons.filter((item) => item.id !== button.id),
            })
          }
        >
          <X size={14} />
        </IconButton>
      </div>
      <div
        className="button-action-picker"
        role="group"
        aria-label={`Действие кнопки ${index + 1}`}
      >
        <button
          type="button"
          aria-pressed={!isUrl}
          onClick={() => patch({ action: "transition" })}
        >
          <ArrowRight size={15} />К сообщению
        </button>
        <button
          type="button"
          aria-pressed={isUrl}
          onClick={() => patch({ action: "url", url: button.url ?? "" })}
        >
          <Link size={15} />
          Открыть ссылку
        </button>
      </div>
      <div className="button-color-field">
        <span>Цвет</span>
        <div
          className="button-color-picker"
          role="group"
          aria-label={`Цвет кнопки ${index + 1}`}
        >
          {[undefined, ...buttonStyles].map((style) => (
            <button
              key={style ?? "default"}
              type="button"
              className="button-color-swatch"
              data-button-style={style}
              title={style ? buttonStyleLabels[style] : "По умолчанию"}
              aria-label={style ? buttonStyleLabels[style] : "По умолчанию"}
              aria-pressed={button.style === style}
              onClick={() => patch({ style })}
            >
              {button.style === style && <Check size={15} strokeWidth={2.5} />}
            </button>
          ))}
        </div>
      </div>
      {isUrl ? (
        <div className="button-url-field">
          <label htmlFor={`button-url-${button.id}`}>Ссылка</label>
          <input
            id={`button-url-${button.id}`}
            aria-label={`Ссылка кнопки ${index + 1}`}
            type="text"
            inputMode="url"
            spellCheck={false}
            placeholder="https://example.com или #{ссылка}"
            value={button.url ?? ""}
            maxLength={2048}
            aria-invalid={invalid}
            aria-describedby={`button-url-hint-${button.id}`}
            onChange={(event) => patch({ url: event.target.value })}
          />
          <small id={`button-url-hint-${button.id}`} data-invalid={invalid}>
            {invalid
              ? "Укажите адрес http://, https://, tg:// или переменную #{ссылка}."
              : "Можно вставить #{ссылка} целиком или в часть адреса. Задайте значение в «Коде» до отправки сообщения."}
          </small>
        </div>
      ) : (
        <p className="button-transition-hint">
          <ArrowRight size={14} />
          {target
            ? `Переход: ${target}`
            : "Потяните кружок справа на кнопке к нужному блоку."}
        </p>
      )}
    </div>
  );
}
