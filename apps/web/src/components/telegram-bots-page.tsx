"use client";
import { LoaderCircle, Send } from "lucide-react";
import { useEditor } from "@/lib/editor-store";
import { BotConnectionsContent } from "./bot-connections";
import { useWorkspace } from "./workspace-context";

export function TelegramBotsPage() {
  const {
    bots,
    botsLoading,
    botsError,
    refreshBots,
    selectedBot,
    selectBot,
    receiveBots,
  } = useWorkspace();
  const project = useEditor((s) => s.remote?.project);
  return (
    <>
      <div className="section-toolbar">
        <h2>
          <Send size={16} />
          Telegram-боты
        </h2>
        <span className="section-count">{bots.bots.length}</span>
      </div>
      <div className="workspace-page bots-page">
        <div className="page-intro">
          <p>Подключения ботов для воронок этого проекта.</p>
        </div>
        {botsLoading ? (
          <div className="page-loading" role="status">
            <LoaderCircle size={18} className="spin" />
            Загружаем ботов
          </div>
        ) : botsError ? (
          <div className="page-error" role="alert">
            <p>{botsError}</p>
            <button className="button" onClick={refreshBots}>
              Повторить
            </button>
          </div>
        ) : (
          <section
            className="workspace-panel bots-panel"
            aria-label="Подключения Telegram"
          >
            <header className="panel-heading">
              <h3>
                {bots.bots.length ? "Подключённые боты" : "Подключить бота"}
              </h3>
            </header>
            {!bots.bots.length && !project?.permissions.bots && (
              <p className="empty-caption">
                В проекте пока нет ботов. Подключение доступно владельцу и
                участникам с правом управления ботами.
              </p>
            )}
            <BotConnectionsContent
              key={project?.id}
              data={bots}
              onChange={receiveBots}
              selectedId={selectedBot}
              onSelect={selectBot}
              projectId={project?.id ?? ""}
              canManage={project?.permissions.bots ?? false}
            />
          </section>
        )}
      </div>
    </>
  );
}
