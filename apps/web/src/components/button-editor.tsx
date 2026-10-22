"use client";

import { ArrowRight, Link, X } from "lucide-react";
import type { Block, FlowButton } from "@killer-sb/domain";
import { isTelegramUrl } from "@killer-sb/domain/telegram-text";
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
  const invalid = isUrl && !isTelegramUrl(button.url?.trim() ?? "");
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
      {isUrl ? (
        <div className="button-url-field">
          <label htmlFor={`button-url-${button.id}`}>Ссылка</label>
          <input
            id={`button-url-${button.id}`}
            aria-label={`Ссылка кнопки ${index + 1}`}
            type="url"
            placeholder="https://example.com"
            value={button.url ?? ""}
            maxLength={2048}
            aria-invalid={invalid}
            onChange={(event) => patch({ url: event.target.value })}
          />
          {invalid && <small>Укажите адрес http://, https:// или tg://.</small>}
        </div>
      ) : (
        <p className="button-transition-hint">
          <ArrowRight size={14} />
          {target
            ? `Переход: ${target}`
            : "Проведите стрелку от кнопки к нужному блоку на схеме."}
        </p>
      )}
    </div>
  );
}
