"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ChevronDown,
  Copy,
  File,
  Image,
  MessageSquare,
  Music2,
  Paperclip,
  Plus,
  Rows3,
  Trash2,
  Type,
  Video,
  Workflow,
  X,
} from "lucide-react";
import {
  delayUnitLabels,
  delayUnits,
  getDelay,
  kindLabels,
  maxDelayValue,
  outputHandles,
  type Block,
  type DelayUnit,
} from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";
import { defaultAccents, IconButton } from "./ui";
import { kindIcons } from "./flow-canvas";

function Section({
  title,
  children,
  open = false,
  count,
  name,
  icon,
}: {
  title: string;
  children: ReactNode;
  open?: boolean;
  count?: number;
  name?: string;
  icon?: ReactNode;
}) {
  return (
    <details
      className={`block-section${name ? ` block-section-${name}` : ""}`}
      id={name ? `block-section-${name}` : undefined}
      data-section={name}
      open={open}
    >
      <summary>
        {icon && <span className="section-icon">{icon}</span>}
        <span>{title}</span>
        {count !== undefined && <small>{count}</small>}
        <ChevronDown size={15} />
      </summary>
      <div className="block-section-body">{children}</div>
    </details>
  );
}

function MessageSections() {
  const sections = [
    { name: "message", label: "Сообщение", icon: MessageSquare },
    { name: "attachment", label: "Вложение", icon: Paperclip },
    { name: "buttons", label: "Кнопки", icon: Rows3 },
  ];
  return (
    <nav className="block-content-picker" aria-label="Содержимое блока">
      {sections.map(({ name, label, icon: Icon }) => (
        <button
          type="button"
          key={name}
          aria-controls={`block-section-${name}`}
          onClick={(event) => {
            const section = event.currentTarget
              .closest(".block-editor-scroll")
              ?.querySelector<HTMLDetailsElement>(`[data-section="${name}"]`);
            if (!section) return;
            section.open = true;
            section.scrollIntoView({ block: "nearest" });
            section
              .querySelector<HTMLElement>("textarea, input, button")
              ?.focus({ preventScroll: true });
          }}
        >
          <Icon size={17} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

function Transition({ block, handle }: { block: Block; handle: string }) {
  const nodes = useEditor((s) => s.flow.nodes);
  const edge = useEditor((s) =>
    s.flow.edges.find(
      (e) => e.source === block.id && e.sourceHandle === handle,
    ),
  );
  const label =
    handle === "next"
      ? "Следующий блок"
      : block.kind === "condition"
        ? handle === "yes"
          ? "Да"
          : "Нет"
        : (block.buttons.find((b) => b.id === handle)?.label ?? handle);
  return (
    <div className="transition-field">
      <label htmlFor={`next-${handle}`}>{label}</label>
      <div className="transition-row">
        <select
          id={`next-${handle}`}
          value={edge?.target ?? ""}
          onChange={(e) =>
            e.target.value
              ? useEditor.getState().connect(block.id, e.target.value, handle)
              : edge && useEditor.getState().disconnect([edge.id])
          }
        >
          <option value="">
            {handle === "next" && block.kind !== "start"
              ? "Завершить ветку"
              : "Выберите блок"}
          </option>
          {nodes
            .filter((n) => n.id !== block.id && n.kind !== "start")
            .map((n) => (
              <option value={n.id} key={n.id}>
                {n.title}
              </option>
            ))}
        </select>
        <IconButton
          label={edge ? `Открыть блок: ${label}` : `Создать блок: ${label}`}
          onClick={() =>
            edge
              ? useEditor.getState().select(edge.target)
              : useEditor
                  .getState()
                  .addBlock("message", undefined, block.id, handle)
          }
        >
          {edge ? <ArrowRight size={16} /> : <Plus size={16} />}
        </IconButton>
      </div>
    </div>
  );
}

export function BlockEditor() {
  const remote = useEditor((s) => s.remote);
  const storageMessage = useEditor((s) => s.storageMessage);
  const block = useEditor((s) =>
    s.flow.nodes.find((n) => n.id === s.selectedId),
  );
  const update = useEditor((s) => s.updateBlock);
  const [width, setWidth] = useState(420);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const bounds = () => ({
    min: Math.min(300, window.innerWidth - 76),
    max: Math.max(
      300,
      Math.min(
        800,
        window.innerWidth < 900
          ? window.innerWidth - 64
          : window.innerWidth - 320,
      ),
    ),
  });
  const clamp = (value: number) => {
    const b = bounds();
    return Math.max(b.min, Math.min(b.max, value));
  };
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem("flowbot:panel-width"));
      setWidth(clamp(saved || 420));
    } catch {}
  }, []);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (drag.current)
        setWidth(clamp(drag.current.width + drag.current.x - e.clientX));
    };
    const up = () => {
      if (!drag.current) return;
      drag.current = null;
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
      setWidth((value) => {
        try {
          localStorage.setItem("flowbot:panel-width", String(value));
        } catch {}
        return value;
      });
    };
    const resize = () => setWidth((value) => clamp(value));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("resize", resize);
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    };
  }, []);
  if (!block) return null;
  const Icon = kindIcons[block.kind];
  const accent = defaultAccents[block.kind];
  const delay = getDelay(block);
  function setDelay(value: number, unit: DelayUnit) {
    update(block!.id, {
      delay: {
        value: Math.max(
          1,
          Math.min(maxDelayValue(unit), Math.trunc(value) || 1),
        ),
        unit,
      },
    });
  }
  const media = [
    { kind: "image", label: "Фото", icon: Image },
    { kind: "video", label: "Видео", icon: Video },
    { kind: "audio", label: "Аудио", icon: Music2 },
    { kind: "file", label: "Файл", icon: File },
  ] as const;
  const editable =
    !remote ||
    (!storageMessage &&
      remote.project.permissions.edit &&
      remote.editingId === block.id &&
      remote.leaseState === "owned");
  return (
    <aside
      className="block-editor"
      style={{ width, flexBasis: width }}
      aria-label="Редактор блока"
    >
      <div
        className="panel-resize-handle"
        role="separator"
        aria-label="Ширина настроек блока"
        aria-orientation="vertical"
        aria-valuemin={300}
        aria-valuemax={800}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, width };
          document.body.style.cursor = "col-resize";
          document.body.style.userSelect = "none";
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            const next = clamp(width + (e.key === "ArrowLeft" ? 24 : -24));
            setWidth(next);
            try {
              localStorage.setItem("flowbot:panel-width", String(next));
            } catch {}
          }
        }}
      />
      <div className="block-editor-top">
        <span className={`block-icon accent-${accent}`}>
          <Icon size={17} />
        </span>
        <span>{kindLabels[block.kind]}</span>
        <div className="block-editor-actions">
          <IconButton
            label="Копировать блок"
            disabled={
              block.kind === "start" || !remote?.project.permissions.edit
            }
            onClick={() => useEditor.getState().duplicate(block.id)}
          >
            <Copy size={16} />
          </IconButton>
          <IconButton
            label="Удалить блок"
            disabled={block.kind === "start" || !editable}
            onClick={() => useEditor.getState().remove(block.id)}
          >
            <Trash2 size={16} />
          </IconButton>
          <IconButton
            label="Закрыть настройки блока"
            onClick={() => useEditor.getState().select(null)}
          >
            <X size={18} />
          </IconButton>
        </div>
      </div>
      {remote && !editable && (
        <div className="block-edit-status" role="status">
          {!remote.project.permissions.edit
            ? "Доступно только чтение"
            : (remote.leaseMessage ?? "Открываем блок для редактирования…")}
        </div>
      )}
      <div className="block-name-field">
        <input
          disabled={!editable}
          aria-label="Название блока"
          maxLength={100}
          value={block.title}
          onChange={(e) => update(block.id, { title: e.target.value })}
        />
      </div>
      <div className="block-editor-scroll" key={block.id}>
        <fieldset disabled={!editable}>
          {block.kind === "start" && (
            <Section title="Условие запуска" icon={<Icon size={17} />} open>
              <label className="editor-label" htmlFor="start-command">
                Команда
              </label>
              <input
                id="start-command"
                value={block.text}
                maxLength={100}
                onChange={(e) => update(block.id, { text: e.target.value })}
              />
              <p className="editor-help">Например, /start или /lesson.</p>
            </Section>
          )}
          {block.kind === "message" && (
            <>
              <MessageSections />
              <Section
                title="Сообщение"
                name="message"
                icon={<MessageSquare size={17} />}
                open
              >
                <div className="message-input">
                  <textarea
                    aria-label="Текст сообщения"
                    rows={7}
                    maxLength={block.attachment ? 1024 : 4096}
                    value={block.text}
                    placeholder="Введите текст сообщения"
                    onChange={(e) => update(block.id, { text: e.target.value })}
                  />
                  <div className="message-input-footer">
                    <button
                      type="button"
                      disabled={
                        block.text.length + "{first_name}".length >
                        (block.attachment ? 1024 : 4096)
                      }
                      onClick={() =>
                        update(block.id, { text: `${block.text}{first_name}` })
                      }
                    >
                      <Type size={13} />
                      Вставить имя
                    </button>
                    <span>
                      {block.text.length} / {block.attachment ? 1024 : 4096}
                    </span>
                  </div>
                </div>
              </Section>
              <Section
                title="Вложение"
                name="attachment"
                icon={<Paperclip size={17} />}
                open={Boolean(block.attachment)}
              >
                <div className="attachment-types">
                  {media.map((item) => (
                    <button
                      key={item.kind}
                      className={
                        block.attachment?.kind === item.kind ? "active" : ""
                      }
                      aria-pressed={block.attachment?.kind === item.kind}
                      onClick={() =>
                        update(block.id, {
                          attachment: {
                            kind: item.kind,
                            url: block.attachment?.url ?? "",
                          },
                        })
                      }
                    >
                      <item.icon size={18} />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
                {block.attachment && (
                  <div className="attachment-input">
                    <label className="editor-label" htmlFor="attachment-url">
                      Ссылка на{" "}
                      {
                        {
                          image: "изображение",
                          video: "видео",
                          audio: "аудио",
                          file: "файл",
                        }[block.attachment.kind]
                      }
                    </label>
                    <input
                      id="attachment-url"
                      type="url"
                      value={block.attachment.url}
                      placeholder="https://…"
                      maxLength={2048}
                      onChange={(e) =>
                        update(block.id, {
                          attachment: {
                            ...block.attachment!,
                            url: e.target.value,
                          },
                        })
                      }
                    />
                    <button
                      className="text-button"
                      onClick={() => update(block.id, { attachment: null })}
                    >
                      <Trash2 size={13} />
                      Убрать вложение
                    </button>
                  </div>
                )}
              </Section>
              <Section
                title="Кнопки"
                name="buttons"
                icon={<Rows3 size={17} />}
                count={block.buttons.length}
                open={block.buttons.length > 0}
              >
                {block.buttons.map((button, i) => (
                  <div className="button-editor" key={button.id}>
                    <span className="button-position" aria-hidden="true">
                      {i + 1}
                    </span>
                    <input
                      aria-label={`Текст кнопки ${i + 1}`}
                      maxLength={64}
                      value={button.label}
                      onChange={(e) =>
                        update(block.id, {
                          buttons: block.buttons.map((b) =>
                            b.id === button.id
                              ? { ...b, label: e.target.value }
                              : b,
                          ),
                        })
                      }
                    />
                    <IconButton
                      label={`Удалить кнопку ${i + 1}`}
                      onClick={() =>
                        update(block.id, {
                          buttons: block.buttons.filter(
                            (b) => b.id !== button.id,
                          ),
                        })
                      }
                    >
                      <X size={14} />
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
                  <Plus size={15} />
                  Добавить кнопку
                </button>
              </Section>
            </>
          )}
          {block.kind === "delay" && (
            <Section title="Задержка" icon={<Icon size={17} />} open>
              <label htmlFor="delay-value" className="editor-label">
                Время ожидания
              </label>
              <div className="delay-fields">
                <input
                  id="delay-value"
                  type="number"
                  min={1}
                  max={maxDelayValue(delay.unit)}
                  step={1}
                  value={delay.value}
                  onChange={(e) => setDelay(Number(e.target.value), delay.unit)}
                />
                <select
                  aria-label="Единица времени"
                  value={delay.unit}
                  onChange={(e) =>
                    setDelay(delay.value, e.target.value as DelayUnit)
                  }
                >
                  {delayUnits.map((unit) => (
                    <option key={unit} value={unit}>
                      {delayUnitLabels[unit]}
                    </option>
                  ))}
                </select>
              </div>
            </Section>
          )}
          {(block.kind === "action" || block.kind === "condition") && (
            <Section
              title={block.kind === "action" ? "Действие" : "Условие"}
              icon={<Icon size={17} />}
              open
            >
              <label htmlFor="block-tag" className="editor-label">
                {block.kind === "action" ? "Добавить метку" : "Проверить метку"}
              </label>
              <input
                id="block-tag"
                maxLength={80}
                value={block.tag}
                onChange={(e) => update(block.id, { tag: e.target.value })}
              />
            </Section>
          )}
          {block.kind !== "start" && (
            <Section
              title="Переходы"
              name="transitions"
              icon={<Workflow size={17} />}
            >
              {outputHandles(block).map((handle) => (
                <Transition key={handle} block={block} handle={handle} />
              ))}
            </Section>
          )}
        </fieldset>
      </div>
      <div className="block-editor-footer">
        <button
          className="button button-dark"
          onClick={() => useEditor.getState().select(null)}
        >
          Готово
        </button>
      </div>
    </aside>
  );
}
