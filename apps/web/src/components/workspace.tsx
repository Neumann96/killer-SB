"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  Clock3,
  Command,
  FileCheck2,
  GitBranch,
  Layers3,
  Mail,
  Pencil,
  Play,
  Redo2,
  Send,
  Settings2,
  Undo2,
  Users,
  Workflow,
} from "lucide-react";
import {
  validateFlow,
  type Flow,
  type ValidationIssue,
} from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";
import { useLocalProject } from "@/lib/use-local-project";
import { FlowCanvas } from "./flow-canvas";
import { Inspector } from "./inspector";
import { Broadcasts } from "./broadcasts";
import { Simulator } from "./simulator";
import { Dialog, IconButton } from "./ui";

type Modal = "guide" | "publication" | "settings" | null;

function SaveIndicator() {
  const status = useEditor((state) => state.saveStatus);
  const labels = {
    loading: "Открываем схему…",
    pending: "Сохраняем…",
    saved: "Сохранено в браузере",
    error: "Не удалось сохранить",
    conflict: "Изменено в другой вкладке",
  };
  return (
    <span className={`save-indicator save-${status}`} role="status">
      {status === "saved" ? (
        <CheckCircle2 size={13} />
      ) : (
        <span className="status-dot" />
      )}
      {labels[status]}
    </span>
  );
}

function EditorTitle() {
  const title = useEditor((state) => state.flow.title);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  return editing ? (
    <input
      className="flow-title-input"
      aria-label="Название сценария"
      autoFocus
      maxLength={100}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        useEditor.getState().rename(value.trim());
        setEditing(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setValue(title);
          setEditing(false);
        }
      }}
    />
  ) : (
    <div className="flow-title">
      <h1>{title}</h1>
      <IconButton
        label="Переименовать сценарий"
        onClick={() => {
          setValue(title);
          setEditing(true);
        }}
      >
        <Pencil size={14} />
      </IconButton>
    </div>
  );
}

function HistoryControls({ exportFlow }: { exportFlow: () => void }) {
  const undoAvailable = useEditor((state) => state.history.length > 0);
  const redoAvailable = useEditor((state) => state.future.length > 0);
  return (
    <div className="history-controls">
      <IconButton
        label="Отменить (Ctrl+Z)"
        disabled={!undoAvailable}
        onClick={() => useEditor.getState().undo()}
      >
        <Undo2 size={16} />
      </IconButton>
      <IconButton
        label="Повторить (Ctrl+Shift+Z)"
        disabled={!redoAvailable}
        onClick={() => useEditor.getState().redo()}
      >
        <Redo2 size={16} />
      </IconButton>
      <span className="control-divider" />
      <IconButton label="Скачать сценарий JSON" onClick={exportFlow}>
        <ArrowDownToLine size={16} />
      </IconButton>
    </div>
  );
}

export function Workspace() {
  useLocalProject();
  const [page, setPage] = useState<"editor" | "broadcasts">("editor");
  const [modal, setModal] = useState<Modal>(null);
  const [testFlow, setTestFlow] = useState<Flow | null>(null);
  const [issues, setIssues] = useState<ValidationIssue[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [publishedNow, setPublishedNow] = useState(false);
  const publication = useEditor((state) => state.publication);
  const ready = useEditor((state) => state.ready);
  const storageMessage = useEditor((state) => state.storageMessage);
  const notify = useCallback((message: string) => setToast(message), []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement;
      if (
        target.closest('input, textarea, select, [contenteditable="true"]') ||
        document.querySelector("dialog[open]")
      )
        return;
      if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) useEditor.getState().redo();
        else useEditor.getState().undo();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  function check(): boolean {
    const result = validateFlow(useEditor.getState().flow);
    if (result.length) {
      setIssues(result);
      return false;
    }
    return true;
  }
  function publish() {
    if (!check()) return;
    useEditor.getState().publish();
    setPublishedNow(true);
    setModal("publication");
  }
  function exportFlow() {
    const state = useEditor.getState();
    const blob = new Blob(
      [
        JSON.stringify(
          {
            schemaVersion: 1,
            flow: state.flow,
            publication: state.publication,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "killer-sb-scenario.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("Сценарий экспортирован в JSON");
  }
  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">
            <span />
            <span />
            <span />
          </span>
          <div>
            <strong>
              killer-SB<span className="brand-point">.</span>
            </strong>
            <small>РАБОЧЕЕ ПРОСТРАНСТВО</small>
          </div>
        </div>
        <div className="project-switch">
          <span className="project-avatar">01</span>
          <div>
            <strong>Мой проект</strong>
            <small>Telegram</small>
          </div>
          <span className="project-status" />
        </div>
        <div className="nav-label">УПРАВЛЕНИЕ</div>
        <nav aria-label="Разделы проекта">
          <button
            aria-label="Конструктор"
            className={`nav-item ${page === "editor" ? "active" : ""}`}
            onClick={() => setPage("editor")}
          >
            <Workflow size={18} />
            <span>Конструктор</span>
            <span className="nav-indicator" />
          </button>
          <button
            aria-label="Рассылки"
            className={`nav-item ${page === "broadcasts" ? "active" : ""}`}
            onClick={() => setPage("broadcasts")}
          >
            <Mail size={18} />
            <span>Рассылки</span>
          </button>
          <button
            className="nav-item"
            disabled
            title="Управление реальной аудиторией появится после подключения Telegram"
          >
            <Users size={18} />
            <span>Аудитория</span>
            <span className="soon-label">Позже</span>
          </button>
        </nav>
        <div className="sidebar-spacer" />
        <div className="quick-guide">
          <span className="guide-icon">
            <GitBranch size={19} />
          </span>
          <strong>От идеи до диалога</strong>
          <p>
            Соберите первый сценарий
            <br />в несколько шагов.
          </p>
          <button onClick={() => setModal("guide")}>
            Короткий гид
            <ArrowUpRight size={14} />
          </button>
        </div>
        <button aria-label="О прототипе" className="sidebar-help" onClick={() => setModal("settings")}>
          <Settings2 size={17} />
          <span>О прототипе</span>
          <span className="shortcut">
            <Command size={10} />
          </span>
        </button>
        <div className="sidebar-user">
          <span className="user-avatar">К</span>
          <div>
            <strong>Личное пространство</strong>
            <small>Локальный прототип</small>
          </div>
          <span className="user-dot" />
        </div>
      </aside>
      <section className="workspace" aria-busy={!ready} inert={!ready}>
        <header className="topbar">
          <div className="breadcrumbs">
            <span className="breadcrumb-icon">
              <Layers3 size={15} />
            </span>
            <span>Мой проект</span>
            <ChevronRight size={13} />
            <strong>{page === "editor" ? "Конструктор" : "Рассылки"}</strong>
          </div>
          <div className="topbar-right">
            <span className="prototype-pill">
              <span />
              ПРОТОТИП
            </span>
            <IconButton
              label="Как пользоваться редактором"
              onClick={() => setModal("guide")}
            >
              <CircleHelp size={18} />
            </IconButton>
          </div>
        </header>
        {page === "editor" ? (
          <>
            <div className="editor-heading">
              <div>
                <div className="heading-eyebrow">
                  <span className="telegram-mini">
                    <Send size={11} />
                  </span>
                  TELEGRAM-СЦЕНАРИЙ
                  <span className="eyebrow-divider" />
                  <span className="draft-status">Черновик</span>
                </div>
                <EditorTitle />
              </div>
              <div className="heading-actions">
                <button
                  className="button test-button"
                  aria-label="Тестировать"
                  disabled={!ready}
                  onClick={() => {
                    if (check())
                      setTestFlow(structuredClone(useEditor.getState().flow));
                  }}
                >
                  <Play size={14} />
                  <span>Тестировать</span>
                </button>
                <button
                  className="button button-dark publish-button"
                  aria-label="Опубликовать"
                  disabled={!ready}
                  onClick={publish}
                >
                  <span>Опубликовать</span>
                  <ArrowUpRight size={16} />
                </button>
              </div>
            </div>
            <div className="editor-toolbar">
              <div className="editor-tabs">
                <button className="active">
                  <Workflow size={14} />
                  Схема
                </button>
                <button
                  onClick={() => {
                    setPublishedNow(false);
                    setModal("publication");
                  }}
                >
                  <FileCheck2 size={14} />
                  Публикация{publication && <span>v{publication.number}</span>}
                </button>
              </div>
              <div className="toolbar-right">
                <SaveIndicator />
                <HistoryControls exportFlow={exportFlow} />
              </div>
            </div>
            {storageMessage && (
              <div className="storage-warning" role="alert">
                {storageMessage}
                <button onClick={exportFlow}>Экспортировать</button>
              </div>
            )}
            <div className="editor-workarea">
              <FlowCanvas />
              <Inspector />
            </div>
          </>
        ) : (
          <Broadcasts notify={notify} />
        )}
      </section>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={16} />
          {toast}
        </div>
      )}
      {testFlow && (
        <Simulator flow={testFlow} onClose={() => setTestFlow(null)} />
      )}
      {issues && (
        <Dialog
          title="Проверим сценарий перед запуском"
          onClose={() => setIssues(null)}
        >
          <div className="dialog-content">
            <p className="dialog-description">
              Осталось настроить несколько деталей:
            </p>
            <div className="validation-list">
              {issues.map((issue, index) => (
                <button
                  key={index}
                  disabled={!issue.nodeId}
                  onClick={() => {
                    if (issue.nodeId) useEditor.getState().select(issue.nodeId);
                    setIssues(null);
                  }}
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  {issue.message}
                  {issue.nodeId && <ArrowRight size={15} />}
                </button>
              ))}
            </div>
            <button
              className="button button-dark"
              onClick={() => setIssues(null)}
            >
              Вернуться к схеме
            </button>
          </div>
        </Dialog>
      )}
      {modal === "publication" && (
        <Dialog
          title={publishedNow ? "Версия готова" : "Опубликованная версия"}
          onClose={() => setModal(null)}
        >
          <div className="dialog-content publication-content">
            <span
              className={`publication-icon ${publication ? "has-publication" : ""}`}
            >
              {publication ? <Check size={28} /> : <FileCheck2 size={28} />}
            </span>
            <h3>
              {publication
                ? `Версия ${publication.number}`
                : "Сначала соберём сценарий"}
            </h3>
            <p>
              {publication
                ? "Снимок сценария сохранён отдельно от черновика. Следующие правки его не изменят."
                : "После проверки схема сохранится отдельной версией. К ней можно вернуться, продолжая редактировать черновик."}
            </p>
            {publication && (
              <div className="publication-meta">
                <span>{publication.flow.nodes.length} блоков</span>
                <span>
                  {new Date(publication.createdAt).toLocaleString("ru-RU", {
                    day: "numeric",
                    month: "long",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            )}
            <div className="panel-note">
              <Send size={17} />
              <p>
                Это локальная публикация. Telegram ещё не подключён, сообщения
                не отправляются.
              </p>
            </div>
            <div className="dialog-actions">
              <button className="button" onClick={() => setModal(null)}>
                Продолжить работу
              </button>
              {publication && (
                <button
                  className="button button-dark"
                  onClick={() => {
                    setTestFlow(structuredClone(publication.flow));
                    setModal(null);
                  }}
                >
                  <Play size={14} />
                  Тест версии
                </button>
              )}
            </div>
          </div>
        </Dialog>
      )}
      {modal === "guide" && (
        <Dialog title="Ваша первая воронка" onClose={() => setModal(null)}>
          <div className="dialog-content guide-content">
            <span className="eyebrow">
              ОТ ПЕРВОГО СООБЩЕНИЯ ДО НУЖНОГО ДЕЙСТВИЯ
            </span>
            {[
              {
                icon: Workflow,
                title: "Соберите путь",
                text: "Нажмите на блок, измените сообщение и кнопки. Потяните от точки справа к следующему блоку или выберите переход в настройках.",
              },
              {
                icon: Play,
                title: "Посмотрите глазами подписчика",
                text: "Кнопка «Тестировать» открывает диалог. Выберите ветку и пропустите задержку, чтобы проверить весь путь.",
              },
              {
                icon: FileCheck2,
                title: "Сохраните версию",
                text: "Публикация создаёт отдельный снимок. Черновик сохраняется в браузере; JSON можно скачать кнопкой со стрелкой вниз.",
              },
            ].map((step, index) => (
              <div className="guide-step" key={step.title}>
                <span className="guide-step-number">0{index + 1}</span>
                <div>
                  <h3>
                    <step.icon size={16} />
                    {step.title}
                  </h3>
                  <p>{step.text}</p>
                </div>
              </div>
            ))}
            <button
              className="button button-dark"
              onClick={() => setModal(null)}
            >
              К сценарию
              <ArrowRight size={15} />
            </button>
          </div>
        </Dialog>
      )}
      {modal === "settings" && (
        <Dialog title="Рабочий прототип" onClose={() => setModal(null)}>
          <div className="dialog-content">
            <p className="dialog-description">
              Здесь проверяем дизайн и удобство редактора до подключения
              настоящих ботов.
            </p>
            <div className="about-list">
              <p>
                <CheckCircle2 size={16} />
                Блоки, кнопки, переходы и отмена изменений
              </p>
              <p>
                <CheckCircle2 size={16} />
                Автосохранение в этом браузере
              </p>
              <p>
                <CheckCircle2 size={16} />
                Тестирование веток и локальная публикация
              </p>
              <p>
                <Clock3 size={16} />
                Telegram, серверное хранение и отправки — следующий этап
              </p>
            </div>
            <div className="panel-note">
              <p>
                Токены ботов пока не вводятся. Сохранённые данные доступны
                только в текущем браузере; для переноса скачайте JSON.
              </p>
            </div>
            <button
              className="button button-dark"
              onClick={() => setModal(null)}
            >
              Понятно
            </button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
