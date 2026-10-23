"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  Code2,
  Copy,
  MessageSquare,
  Paperclip,
  Plus,
  Rows3,
  Trash2,
  X,
} from "lucide-react";
import {
  delayUnitLabels,
  delayUnits,
  getDelay,
  kindLabels,
  maxDelayValue,
  type Block,
  type DelayUnit,
} from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";
import { defaultAccents, IconButton } from "./ui";
import { kindIcons } from "./flow-canvas";
import { AttachmentEditor } from "./attachment-editor";
import { MessageEditor } from "./message-editor";
import { CodeEditor } from "./code-editor";
import { ButtonEditor } from "./button-editor";
import { BlockActions } from "./block-actions";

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

function MessageSections({
  block,
  editable,
}: {
  block: Block;
  editable: boolean;
}) {
  const update = useEditor((state) => state.updateBlock);
  const sections = [
    { name: "message", label: "Сообщение", icon: MessageSquare },
    { name: "attachment", label: "Вложение", icon: Paperclip },
    { name: "buttons", label: "Кнопки", icon: Rows3 },
    { name: "code", label: "Код", icon: Code2 },
  ] as const;
  type SectionName = (typeof sections)[number]["name"];
  const picker = useRef<HTMLElement>(null);
  const [requested, setRequested] = useState({
    message: true,
    attachment: false,
    buttons: false,
    code: false,
    focus: null as SectionName | null,
  });
  const visible = {
    message: true,
    attachment: requested.attachment || Boolean(block.attachment),
    buttons: requested.buttons || block.buttons.length > 0,
    code: requested.code || Boolean(block.code),
  };
  useEffect(() => {
    if (!requested.focus) return;
    const section = picker.current
      ?.closest(".block-editor-scroll")
      ?.querySelector<HTMLDetailsElement>(
        `[data-section="${requested.focus}"]`,
      );
    if (!section) return;
    section.open = true;
    section.scrollIntoView({ block: "nearest" });
    section
      .querySelector<HTMLElement>(
        'textarea:not(:disabled), input:not([type="file"]):not(:disabled), button:not(:disabled)',
      )
      ?.focus({ preventScroll: true });
  }, [requested]);
  return (
    <>
      <nav
        ref={picker}
        className="block-content-picker"
        aria-label="Содержимое блока"
      >
        {sections.map(({ name, label, icon: Icon }) => (
          <button
            type="button"
            key={name}
            aria-controls={visible[name] ? `block-section-${name}` : undefined}
            data-added={visible[name]}
            aria-pressed={visible[name]}
            title={
              name === "attachment" && visible.attachment
                ? "Отключить вложение"
                : visible[name]
                  ? `Открыть: ${label}`
                  : `Добавить: ${label}`
            }
            onClick={() => {
              if (name === "attachment" && visible.attachment) {
                update(block.id, { attachment: null });
                setRequested((current) => ({
                  ...current,
                  attachment: false,
                  focus: null,
                }));
                return;
              }
              setRequested((current) => ({
                ...current,
                [name]: true,
                focus: name,
              }));
            }}
          >
            <Icon size={17} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <Section
        title="Сообщение"
        name="message"
        icon={<MessageSquare size={17} />}
        open
      >
        <MessageEditor block={block} />
      </Section>
      {visible.attachment && (
        <Section
          title="Вложение"
          name="attachment"
          icon={<Paperclip size={17} />}
          open
        >
          <AttachmentEditor block={block} editable={editable} />
        </Section>
      )}
      {visible.buttons && (
        <Section
          title="Кнопки"
          name="buttons"
          icon={<Rows3 size={17} />}
          count={block.buttons.length}
          open
        >
          {block.buttons.map((button, index) => (
            <ButtonEditor
              key={button.id}
              block={block}
              button={button}
              index={index}
            />
          ))}
          <button
            type="button"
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
      )}
      {visible.code && (
        <Section title="Код" name="code" icon={<Code2 size={17} />} open>
          <CodeEditor block={block} />
        </Section>
      )}
    </>
  );
}

export function BlockEditor() {
  const hasOtherStart = useEditor((state) =>
    state.flow.nodes.some(
      (node) => node.kind === "start" && node.id !== state.selectedId,
    ),
  );
  const remote = useEditor((s) => s.remote);
  const sheetId = useEditor((s) => s.activeSheetId);
  const storageMessage = useEditor((s) => s.storageMessage);
  const block = useEditor((s) =>
    s.flow.nodes.find((n) => n.id === s.selectedId),
  );
  const blockId = block?.id;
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
    if (!blockId) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        document.querySelector("dialog[open]")
      )
        return;
      const state = useEditor.getState();
      if (!state.ready || state.selectedId !== blockId) return;
      event.preventDefault();
      state.select(null);
    };
    // Let nested editors handle Escape before closing the entire inspector.
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [blockId]);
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
        className={`panel-resize-handle accent-${accent}`}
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
          {block.kind === "message" && (
            <BlockActions
              key={block.id}
              blockId={block.id}
              title={block.title || "Сообщение"}
            />
          )}
          <IconButton
            label="Копировать блок"
            disabled={!remote?.project.permissions.edit}
            onClick={() => useEditor.getState().duplicate(block.id)}
          >
            <Copy size={16} />
          </IconButton>
          <IconButton
            label="Удалить блок"
            disabled={(block.kind === "start" && !hasOtherStart) || !editable}
            onClick={() => useEditor.getState().remove(block.id)}
          >
            <Trash2 size={16} />
          </IconButton>
          <IconButton
            label="Закрыть настройки блока"
            title="Закрыть настройки блока (Esc)"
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
                Команды и теги
              </label>
              <input
                id="start-command"
                value={block.text}
                maxLength={2048}
                placeholder="/start; /lesson; promo"
                aria-describedby="start-command-help"
                onChange={(e) => update(block.id, { text: e.target.value })}
              />
              <p className="editor-help" id="start-command-help">
                Разделяйте через ; — сработает любой вариант. Например: /start;
                /lesson; promo. Тег promo также сработает при входе по ссылке с
                start=promo. Точная метка важнее общего /start.
              </p>
            </Section>
          )}
          {block.kind === "message" && (
            <MessageSections
              key={`${remote?.project.id}:${sheetId}:${block.id}`}
              block={block}
              editable={editable}
            />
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
        </fieldset>
      </div>
      <div className="block-editor-footer">
        <button
          className="button button-dark"
          title="Сохранить и закрыть (Esc)"
          onClick={() => useEditor.getState().select(null)}
        >
          Готово
        </button>
      </div>
    </aside>
  );
}
