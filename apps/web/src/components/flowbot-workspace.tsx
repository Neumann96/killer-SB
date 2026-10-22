"use client";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  FileCheck2,
  LoaderCircle,
  Mail,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  Redo2,
  Send,
  Undo2,
  Workflow,
  X,
} from "lucide-react";
import {
  validateFlow,
  type Flow,
  type ValidationIssue,
} from "@killer-sb/domain";
import { serializeWorkspace, useEditor } from "@/lib/editor-store";
import { useLocalProject } from "@/lib/use-local-project";
import { collaborationClient } from "@/lib/collaboration-client";
import { historyShortcut } from "@/lib/history-shortcuts";
import { FlowCanvas } from "./flow-canvas";
import { BlockEditor } from "./block-editor";
import { Broadcasts } from "./broadcasts";
import { Simulator } from "./simulator";
import { BotConnections, type BotList } from "./bot-connections";
import { Dialog, IconButton } from "./ui";

function SaveState() {
  const status = useEditor((s) => s.saveStatus);
  const label = {
    loading: "Загрузка",
    pending: "Сохраняется",
    saved: "Сохранено",
    error: "Ошибка сохранения",
    conflict: "Изменено в другой вкладке",
  }[status];
  return (
    <span
      className={`compact-save save-${status}`}
      title={label}
      role="status"
      aria-label={label}
    >
      <CheckCircle2 size={14} />
      {status === "error" || status === "conflict" ? label : null}
    </span>
  );
}

export function FlowbotWorkspace({ onProjects }: { onProjects(): void }) {
  useLocalProject();
  const remote = useEditor((s) => s.remote);
  const editable = remote?.project.permissions.edit ?? true;
  const ready = useEditor((s) => s.ready),
    sheets = useEditor((s) => s.sheets),
    activeId = useEditor((s) => s.activeSheetId),
    title = useEditor((s) => s.flow.title);
  const publication = useEditor((s) => s.publication),
    storageMessage = useEditor((s) => s.storageMessage);
  const saveStatus = useEditor((s) => s.saveStatus);
  const canUndo = useEditor((s) =>
      s.remote
        ? s.remote.undo > 0 && s.remote.project.permissions.edit
        : s.history.length > 0,
    ),
    canRedo = useEditor((s) =>
      s.remote
        ? s.remote.redo > 0 && s.remote.project.permissions.edit
        : s.future.length > 0,
    );
  const [page, setPage] = useState<"editor" | "broadcasts">("editor");
  const [navOpen, setNavOpen] = useState(false);
  const [modal, setModal] = useState<
    "bots" | "sheet" | "rename" | "version" | "help" | null
  >(null);
  const [sheetName, setSheetName] = useState("");
  const [test, setTest] = useState<Flow | null>(null),
    [issues, setIssues] = useState<ValidationIssue[] | null>(null);
  const [bots, setBots] = useState<BotList>({ bots: [], workerOnline: false });
  const [selectedBot, setSelectedBot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [toast, setToast] = useState<string | null>(null);
  const [takeover, setTakeover] = useState<{ id: string; flow: Flow } | null>(
    null,
  );
  const notify = useCallback((message: string) => setToast(message), []);
  const receiveBots = useCallback((data: BotList) => {
    setBots(data);
    setSelectedBot((id) =>
      data.bots.some((bot) => bot.id === id) ? id : (data.bots[0]?.id ?? null),
    );
  }, []);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    fetch(`/api/bots?projectId=${remote?.project.id ?? ""}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data.bots)) receiveBots(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ready, receiveBots, remote?.project.id]);
  useEffect(() => {
    const notice = (event: Event) =>
      notify((event as CustomEvent<string>).detail);
    window.addEventListener("flowbot:notice", notice);
    return () => window.removeEventListener("flowbot:notice", notice);
  }, [notify]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!ready || !editable || page !== "editor") return;
      const target =
        e.target instanceof Element ? e.target : document.activeElement;
      const action = historyShortcut(e, {
        textField: Boolean(
          target?.closest(
            "input, textarea, select, [contenteditable]:not([contenteditable=false])",
          ),
        ),
        blockEditor: Boolean(target?.closest(".block-editor")),
        modalOpen: Boolean(document.querySelector("dialog[open]")),
      });
      if (action) {
        e.preventDefault();
        useEditor.getState()[action]();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [ready, editable, page]);
  function check() {
    const problems = validateFlow(useEditor.getState().flow);
    if (problems.length) {
      setIssues(problems);
      return false;
    }
    return true;
  }
  async function exportProject() {
    let workspace;
    try {
      workspace =
        (await collaborationClient()?.exportProject()) ??
        serializeWorkspace(useEditor.getState());
    } catch {
      workspace = {
        schemaVersion: 2,
        activeSheetId: useEditor.getState().activeSheetId,
        sheets: [
          {
            id: useEditor.getState().activeSheetId,
            flow: useEditor.getState().flow,
            publication: useEditor.getState().publication,
          },
        ],
      };
      notify("Сервер недоступен. Скачан текущий лист с вашими правками.");
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(workspace, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "flowbot-project.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function launch(override?: { id: string; flow: Flow }) {
    if (!override && !check()) return;
    const id = override?.id ?? selectedBot;
    if (!id) {
      setModal("bots");
      return;
    }
    const flow = override?.flow ?? structuredClone(useEditor.getState().flow);
    setBusy(true);
    try {
      await collaborationClient()?.flush();
      const response = await fetch(`/api/bots/${id}/flow`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentId: flow.id,
          takeover: Boolean(override),
        }),
      });
      const data = await response.json();
      if (data.requiresTakeover) {
        setTakeover({ id, flow });
        return;
      }
      if (!response.ok)
        throw new Error(data.error ?? "Не удалось запустить воронку.");
      receiveBots(data);
      setTakeover(null);
      if (useEditor.getState().flow.id === flow.id)
        useEditor.setState({
          publication: data.publication,
          saveStatus: "saved",
        });
      notify(
        data.workerOnline
          ? "Воронка запущена. Напишите боту команду старта."
          : "Воронка сохранена. Обработка сообщений пока не запущена.",
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось запустить воронку.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="app-shell flowbot-shell">
      <div className="navigation-rail">
        <aside
          className={`app-navigation ${navOpen ? "expanded" : ""}`}
          onPointerEnter={() => setNavOpen(true)}
          onPointerLeave={() => setNavOpen(false)}
          onFocusCapture={() => setNavOpen(true)}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node))
              setNavOpen(false);
          }}
        >
          <button
            className="navigation-brand"
            aria-label="Развернуть меню"
            aria-expanded={navOpen}
            onClick={() => setNavOpen(true)}
          >
            <span className="flowbot-symbol" aria-hidden="true">
              <span className="brand-initial">f</span>
              <span className="brand-rest">
                <span className="brand-word">
                  {Array.from("lowbot").map((letter, index) => (
                    <span
                      className="brand-letter"
                      key={index}
                      style={{ "--letter-index": index } as CSSProperties}
                    >
                      {letter}
                    </span>
                  ))}
                </span>
              </span>
              <span className="brand-point" />
            </span>
          </button>
          <nav aria-label="Разделы проекта">
            <button
              className={`navigation-item ${page === "editor" ? "active" : ""}`}
              aria-label="Конструктор"
              onClick={() => setPage("editor")}
            >
              <Workflow size={19} />
              <span>Конструктор</span>
            </button>
            <button
              className={`navigation-item ${page === "broadcasts" ? "active" : ""}`}
              aria-label="Рассылки"
              onClick={() => setPage("broadcasts")}
            >
              <Mail size={19} />
              <span>Рассылки</span>
            </button>
            <button
              className="navigation-item"
              aria-label="Telegram-боты"
              onClick={() => setModal("bots")}
            >
              <Send size={18} />
              <span>Telegram-боты</span>
            </button>
          </nav>
          <div className="navigation-space" />
          <button
            className="navigation-item"
            aria-label="Помощь"
            onClick={() => setModal("help")}
          >
            <CircleHelp size={19} />
            <span>Помощь</span>
          </button>
          <button
            className="navigation-account"
            aria-label="Аккаунт и проекты"
            onClick={onProjects}
          >
            <span>{remote?.user.name[0] ?? "К"}</span>
            <strong>{remote?.user.name ?? "Мои проекты"}</strong>
          </button>
        </aside>
      </div>
      <section className="workspace" aria-busy={!ready} inert={!ready}>
        <header className="flowbot-header">
          <div className="flowbot-heading">
            <button
              className="project-switch"
              aria-label="Выбрать проект"
              onClick={onProjects}
            >
              <h1>
                {page === "editor"
                  ? (remote?.project.title ?? "Мой проект")
                  : "Рассылки"}
              </h1>
              <ChevronDown size={13} />
            </button>
          </div>
          <div className="flowbot-header-actions">
            <button
              className="button bot-selector"
              aria-label={
                bots.bots.length ? "Telegram-боты" : "Подключить бота"
              }
              title={bots.bots.length ? "Telegram-боты" : "Подключить бота"}
              onClick={() => setModal("bots")}
            >
              <Send size={14} />
              <span>
                {bots.bots.find((bot) => bot.id === selectedBot)?.name ??
                  "Подключить бота"}
              </span>
              {bots.bots.length > 0 && <ChevronDown size={12} />}
            </button>
            {page === "editor" && (
              <>
                <button
                  className="button"
                  aria-label="Тестировать"
                  onClick={() => {
                    if (check())
                      setTest(structuredClone(useEditor.getState().flow));
                  }}
                >
                  <Play size={14} />
                  <span>Тест</span>
                </button>
                <button
                  className="button button-launch"
                  aria-label="Запустить воронку"
                  disabled={busy || !remote?.project.permissions.publish}
                  onClick={() => launch()}
                >
                  {busy ? (
                    <LoaderCircle className="spin" size={14} />
                  ) : (
                    <ArrowRight size={14} />
                  )}
                  <span>Запустить</span>
                </button>
              </>
            )}
          </div>
        </header>
        {page === "editor" ? (
          <>
            <div className="sheets-toolbar">
              <div
                className="sheet-tabs"
                role="tablist"
                aria-label="Листы воронки"
              >
                {sheets.map((sheet) => (
                  <button
                    key={sheet.id}
                    role="tab"
                    aria-selected={sheet.id === activeId}
                    className={sheet.id === activeId ? "active" : ""}
                    onClick={() => useEditor.getState().switchSheet(sheet.id)}
                    onDoubleClick={() => {
                      if (!editable || sheet.id !== activeId) return;
                      useEditor.getState().switchSheet(sheet.id);
                      setSheetName(
                        sheet.id === activeId ? title : sheet.flow.title,
                      );
                      setModal("rename");
                    }}
                  >
                    <Workflow size={13} />
                    <span>
                      {sheet.id === activeId ? title : sheet.flow.title}
                    </span>
                    {sheet.id === activeId && editable && (
                      <Pencil
                        size={10}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSheetName(title);
                          setModal("rename");
                        }}
                      />
                    )}
                  </button>
                ))}
              </div>
              <IconButton
                label="Создать лист"
                disabled={!editable}
                onClick={() => {
                  setSheetName(`Лист ${sheets.length + 1}`);
                  setModal("sheet");
                }}
              >
                <Plus size={17} />
              </IconButton>
              <div className="sheet-toolbar-space" />
              <SaveState />
              <IconButton
                label="Отменить (Ctrl+Z)"
                disabled={!canUndo}
                onClick={() => useEditor.getState().undo()}
              >
                <Undo2 size={16} />
              </IconButton>
              <IconButton
                label="Повторить (Ctrl+Shift+Z)"
                disabled={!canRedo}
                onClick={() => useEditor.getState().redo()}
              >
                <Redo2 size={16} />
              </IconButton>
              <IconButton
                label="Сохранённая версия"
                disabled={!publication}
                onClick={() => setModal("version")}
              >
                <FileCheck2 size={16} />
              </IconButton>
              <IconButton label="Скачать проект JSON" onClick={exportProject}>
                <ArrowDownToLine size={16} />
              </IconButton>
            </div>
            {storageMessage && (
              <div className="storage-warning" role="alert">
                {storageMessage}
                <button onClick={() => void collaborationClient()?.retrySave()}>
                  Повторить
                </button>
                <button onClick={exportProject}>Экспортировать</button>
                {saveStatus === "conflict" && (
                  <button
                    title="Сначала скачается файл с вашими правками"
                    onClick={() => void collaborationClient()?.recoverShared()}
                  >
                    Открыть общую версию
                  </button>
                )}
              </div>
            )}
            <div className="editor-workarea">
              <FlowCanvas key={activeId} />
              <BlockEditor />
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
      {test && <Simulator flow={test} onClose={() => setTest(null)} />}
      {modal === "bots" && (
        <BotConnections
          data={bots}
          projectId={remote?.project.id ?? ""}
          canManage={remote?.project.permissions.bots ?? false}
          selectedId={selectedBot}
          onSelect={setSelectedBot}
          onChange={receiveBots}
          onClose={() => setModal(null)}
        />
      )}
      {(modal === "sheet" || modal === "rename") && (
        <Dialog
          title={modal === "sheet" ? "Новый лист" : "Название листа"}
          onClose={() => setModal(null)}
        >
          <form
            className="dialog-content"
            onSubmit={(e) => {
              e.preventDefault();
              modal === "sheet"
                ? useEditor.getState().createSheet(sheetName)
                : useEditor.getState().rename(sheetName.trim());
              setModal(null);
            }}
          >
            <label className="editor-label" htmlFor="sheet-name">
              Название
            </label>
            <input
              id="sheet-name"
              autoFocus
              maxLength={100}
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              required
            />
            <div className="dialog-actions">
              <button
                className="button"
                type="button"
                onClick={() => setModal(null)}
              >
                Отмена
              </button>
              <button
                className="button button-dark"
                disabled={!sheetName.trim()}
              >
                {modal === "sheet" ? "Создать лист" : "Сохранить"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {issues && (
        <Dialog title="Проверьте воронку" onClose={() => setIssues(null)}>
          <div className="dialog-content">
            <div className="validation-list">
              {issues.map((issue, index) => (
                <button
                  key={index}
                  onClick={() => {
                    if (issue.nodeId) useEditor.getState().select(issue.nodeId);
                    setIssues(null);
                  }}
                >
                  {issue.message}
                  {issue.nodeId && <ArrowRight size={15} />}
                </button>
              ))}
            </div>
            <button
              className="button button-dark"
              onClick={() => setIssues(null)}
            >
              К воронке
            </button>
          </div>
        </Dialog>
      )}
      {takeover && (
        <Dialog
          title="Переключить бота в flowbot?"
          onClose={() => setTakeover(null)}
        >
          <div className="dialog-content">
            <p className="dialog-description">
              Бот получает сообщения в другом сервисе. После переключения новые
              сообщения начнут поступать в flowbot, а прежнее подключение
              перестанет их получать.
            </p>
            <div className="dialog-actions">
              <button className="button" onClick={() => setTakeover(null)}>
                Отмена
              </button>
              <button
                className="button button-dark"
                disabled={busy}
                onClick={() => launch(takeover)}
              >
                Переключить и запустить
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {modal === "version" && publication && (
        <Dialog
          title={`Версия ${publication.number}`}
          onClose={() => setModal(null)}
        >
          <div className="dialog-content">
            <p className="dialog-description">
              {publication.flow.title} · {publication.flow.nodes.length} блоков.
              Правки листа не меняют сохранённую версию.
            </p>
            <button
              className="button button-dark"
              onClick={() => {
                setTest(structuredClone(publication.flow));
                setModal(null);
              }}
            >
              <Play size={14} />
              Тест версии
            </button>
          </div>
        </Dialog>
      )}
      {modal === "help" && (
        <Dialog title="Работа с воронкой" onClose={() => setModal(null)}>
          <div className="dialog-content guide-content">
            <p>
              Создайте лист и добавьте сообщение кнопкой «+» у стартового блока.
              Соединяйте блоки за круглые точки или выбирайте следующий шаг в
              секции «Переходы».
            </p>
            <p>
              Настройки открываются по нажатию на блок. Их ширину можно менять
              за левую границу. Канва перемещается перетаскиванием свободного
              места.
            </p>
            <p>
              Подключите бота, проверьте путь кнопкой «Тест» и нажмите
              «Запустить». Для отказа от сообщений подписчик может отправить
              /stop.
            </p>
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
