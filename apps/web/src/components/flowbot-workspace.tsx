"use client";
import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { WorkspaceContext } from "./workspace-context";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  LoaderCircle,
  Mail,
  Play,
  Send,
  Workflow,
} from "lucide-react";
import {
  validateFlow,
  type Flow,
  type ValidationIssue,
} from "@killer-sb/domain";
import { useEditor } from "@/lib/editor-store";
import { useLocalProject } from "@/lib/use-local-project";
import { collaborationClient } from "@/lib/collaboration-client";
import { Simulator } from "./simulator";
import { BotConnections, type BotList } from "./bot-connections";
import { Dialog } from "./ui";

export function FlowbotWorkspace({
  onProjects,
  children,
}: {
  onProjects(): void;
  children: ReactNode;
}) {
  useLocalProject();
  const remote = useEditor((s) => s.remote);
  const ready = useEditor((s) => s.ready);
  const pathname = usePathname();
  const page =
    pathname === "/broadcasts"
      ? "broadcasts"
      : pathname === "/bots"
        ? "bots"
        : "editor";
  const [navOpen, setNavOpen] = useState(false);
  const [modal, setModal] = useState<"bots" | "help" | null>(null);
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
  const [botsLoading, setBotsLoading] = useState(true);
  const [botsError, setBotsError] = useState<string | null>(null);
  const refreshBots = useCallback(
    async (signal?: AbortSignal) => {
      setBotsLoading(true);
      setBotsError(null);
      try {
        const response = await fetch(
          `/api/bots?projectId=${remote?.project.id ?? ""}`,
          { signal },
        );
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error ?? "Не удалось загрузить ботов.");
        if (!signal?.aborted) receiveBots(data);
      } catch (error) {
        if (!signal?.aborted)
          setBotsError(
            error instanceof Error
              ? error.message
              : "Не удалось загрузить ботов.",
          );
      } finally {
        if (!signal?.aborted) setBotsLoading(false);
      }
    },
    [remote?.project.id, receiveBots],
  );
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void refreshBots(controller.signal);
    return () => controller.abort();
  }, [ready, refreshBots]);
  useEffect(() => {
    if (pathname !== "/") useEditor.getState().select(null);
    setModal(null);
    setTest(null);
    setIssues(null);
    setTakeover(null);
  }, [pathname]);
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
  function check() {
    const problems = validateFlow(useEditor.getState().flow);
    if (problems.length) {
      setIssues(problems);
      return false;
    }
    return true;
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
    <WorkspaceContext.Provider
      value={{
        bots,
        botsLoading,
        botsError,
        refreshBots: () => void refreshBots(),
        selectedBot,
        selectBot: setSelectedBot,
        receiveBots,
        notify,
        showTest: setTest,
      }}
    >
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
              {[
                {
                  href: "/",
                  key: "editor",
                  label: "Конструктор",
                  Icon: Workflow,
                },
                {
                  href: "/broadcasts",
                  key: "broadcasts",
                  label: "Рассылки",
                  Icon: Mail,
                },
                {
                  href: "/bots",
                  key: "bots",
                  label: "Telegram-боты",
                  Icon: Send,
                },
              ].map(({ href, key, label, Icon }) => (
                <Link
                  key={href}
                  href={href}
                  className={`navigation-item ${page === key ? "active" : ""}`}
                  aria-label={label}
                  aria-current={page === key ? "page" : undefined}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                </Link>
              ))}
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
                <h1>{remote?.project.title ?? "Мой проект"}</h1>
                <ChevronDown size={13} />
              </button>
            </div>
            <div className="flowbot-header-actions">
              {page === "editor" && (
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
              )}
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
          {children}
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
        {issues && (
          <Dialog title="Проверьте воронку" onClose={() => setIssues(null)}>
            <div className="dialog-content">
              <div className="validation-list">
                {issues.map((issue, index) => (
                  <button
                    key={index}
                    onClick={() => {
                      if (issue.nodeId)
                        useEditor.getState().select(issue.nodeId);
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
                Бот получает сообщения в другом сервисе. После переключения
                новые сообщения начнут поступать в flowbot, а прежнее
                подключение перестанет их получать.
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
        {modal === "help" && (
          <Dialog title="Работа с воронкой" onClose={() => setModal(null)}>
            <div className="dialog-content guide-content">
              <p>
                Создайте лист и добавьте сообщение кнопкой «+» у стартового
                блока. Соединяйте блоки за круглые точки на канве.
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
    </WorkspaceContext.Provider>
  );
}
