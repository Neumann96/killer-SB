"use client";
import { useState } from "react";
import {
  Check,
  ExternalLink,
  LoaderCircle,
  Plus,
  Send,
  Square,
} from "lucide-react";
import type { ConnectedBot } from "@killer-sb/server";
import { Dialog } from "./ui";

export type BotList = { bots: ConnectedBot[]; workerOnline: boolean };
export function BotConnections({
  data,
  onChange,
  onClose,
  onSelect,
  selectedId,
  projectId,
  canManage = true,
}: {
  data: BotList;
  onChange: (data: BotList) => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  selectedId: string | null;
  projectId: string;
  canManage?: boolean;
}) {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(data.bots.length === 0);
  const [hookNotice, setHookNotice] = useState(false);
  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/bots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim(), projectId }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Не удалось подключить бота.");
      setToken("");
      setAdding(false);
      setHookNotice(Boolean(result.hasWebhook));
      onChange(result);
      onSelect(
        result.bots.find(
          (bot: ConnectedBot) =>
            !data.bots.some((previous) => previous.id === bot.id),
        )?.id ??
          selectedId ??
          result.bots[0]?.id,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось подключить бота.");
    } finally {
      setBusy(false);
    }
  }
  async function pause(id: string) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/bots/${id}/flow`, {
        method: "DELETE",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      onChange(result);
    } catch {
      setError("Не удалось остановить воронку.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Telegram-боты" className="bot-dialog" onClose={onClose}>
      <div className="dialog-content">
        {data.bots.length > 0 && (
          <div className="connected-bots">
            {data.bots.map((bot) => (
              <div
                className={`connected-bot ${selectedId === bot.id ? "selected" : ""}`}
                key={bot.id}
              >
                <button
                  className="connected-bot-select"
                  onClick={() => onSelect(bot.id)}
                >
                  <span className="bot-avatar">
                    <Send size={18} />
                  </span>
                  <span>
                    <strong>{bot.name}</strong>
                    <small>@{bot.username}</small>
                  </span>
                  {selectedId === bot.id && <Check size={16} />}
                </button>
                <div className="bot-connection-state">
                  <span
                    className={
                      bot.active && data.workerOnline ? "bot-online" : ""
                    }
                  >
                    <i />
                    {bot.active
                      ? data.workerOnline
                        ? `Работает · ${bot.flowTitle}`
                        : "Ожидает запуска обработчика"
                      : "Подключён"}
                  </span>
                  {bot.active && canManage && (
                    <button
                      disabled={busy}
                      onClick={() => pause(bot.id)}
                      title="Остановить воронку"
                    >
                      <Square size={11} />
                      Остановить
                    </button>
                  )}
                </div>
                {bot.lastError && <p className="form-error">{bot.lastError}</p>}
              </div>
            ))}
          </div>
        )}
        {hookNotice && (
          <p className="connection-note">
            У бота есть подключение к другому сервису. Оно сохранено. При
            запуске воронки flowbot предложит переключить получение сообщений.
          </p>
        )}
        {canManage &&
          (adding ? (
            <form className="bot-connect-form" onSubmit={connect}>
              <label htmlFor="bot-token">Токен из BotFather</label>
              <input
                id="bot-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                maxLength={200}
                onChange={(e) => setToken(e.target.value)}
                placeholder="123456789:AA…"
                required
              />
              <p>
                Создайте бота в{" "}
                <a
                  href="https://t.me/BotFather"
                  target="_blank"
                  rel="noreferrer"
                >
                  BotFather <ExternalLink size={11} />
                </a>{" "}
                и вставьте его токен.
              </p>
              <div className="dialog-actions">
                <button
                  className="button button-dark"
                  type="submit"
                  disabled={busy || !token.trim()}
                >
                  {busy ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <Send size={14} />
                  )}
                  {busy ? "Проверяем бота" : "Подключить"}
                </button>
                {data.bots.length > 0 && (
                  <button
                    className="button"
                    type="button"
                    onClick={() => {
                      setAdding(false);
                      setToken("");
                    }}
                  >
                    Отмена
                  </button>
                )}
              </div>
            </form>
          ) : (
            <button className="button" onClick={() => setAdding(true)}>
              <Plus size={15} />
              Подключить ещё бота
            </button>
          ))}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="connection-footnote">
          Бот работает, пока flowbot запущен на этом компьютере. Токен хранится
          зашифрованным на сервере и больше не показывается.
        </p>
        <div className="dialog-actions">
          <button className="button button-dark" onClick={onClose}>
            Готово
          </button>
        </div>
      </div>
    </Dialog>
  );
}
