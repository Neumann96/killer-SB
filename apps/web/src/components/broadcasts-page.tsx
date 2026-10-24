"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  Check,
  CircleAlert,
  Clock3,
  LoaderCircle,
  Mail,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Send,
  Square,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  broadcastLabels,
  type Broadcast,
  type BroadcastInput,
  type BroadcastList,
  type BroadcastState,
} from "@killer-sb/domain/broadcasts";
import { useEditor } from "@/lib/editor-store";
import { messageTextLimit } from "@killer-sb/domain";
import { Dialog, IconButton } from "./ui";
import { useWorkspace } from "./workspace-context";
import { BroadcastMessage } from "./broadcast-message";

const filters: { state: BroadcastState | "all"; label: string }[] = [
  { state: "all", label: "Все" },
  { state: "draft", label: "Черновики" },
  { state: "scheduled", label: "Запланированные" },
  { state: "processing", label: "В процессе" },
  { state: "sent", label: "Отправленные" },
  { state: "stopped", label: "Остановленные" },
  { state: "error", label: "С ошибкой" },
];
function date(value: number) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}
function localDate(value: number) {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function botCount(count: number) {
  const unit = count % 10,
    lastTwo = count % 100;
  return `${count} ${lastTwo >= 11 && lastTwo <= 14 ? "ботов" : unit === 1 ? "бот" : unit >= 2 && unit <= 4 ? "бота" : "ботов"}`;
}
function Status({ state }: { state: BroadcastState }) {
  const Icon =
    state === "sent"
      ? Check
      : state === "error"
        ? CircleAlert
        : state === "stopped"
          ? Square
          : Clock3;
  return (
    <span className={`broadcast-status status-${state}`}>
      <Icon size={14} />
      {broadcastLabels[state]}
    </span>
  );
}
function canEdit(item: Broadcast) {
  return (
    !["processing", "sent"].includes(item.state) &&
    item.delivery?.startedAt == null
  );
}
function Delivery({ item }: { item: Broadcast }) {
  const delivery = item.delivery;
  if (!delivery)
    return item.state === "scheduled" ? (
      <p className="form-error" role="status">
        Этот план сохранён до подключения отправки. Откройте редактирование и
        запланируйте заново или отправьте сейчас.
      </p>
    ) : null;
  return (
    <>
      {delivery.error && (
        <p className="form-error" role="status">
          {delivery.error}
        </p>
      )}
      {delivery.startedAt !== null && (
        <dl aria-label="Прогресс рассылки" aria-live="polite">
          <div>
            <dt>Получателей</dt>
            <dd>
              {delivery.preparing
                ? "Подготавливаем список…"
                : item.recipientCount?.toLocaleString("ru-RU")}
            </dd>
          </div>
          <div>
            <dt>Отправлено</dt>
            <dd>{delivery.sent.toLocaleString("ru-RU")}</dd>
          </div>
          <div>
            <dt>Ошибок</dt>
            <dd>{delivery.failed.toLocaleString("ru-RU")}</dd>
          </div>
          <div>
            <dt>Пропущено</dt>
            <dd>{delivery.skipped.toLocaleString("ru-RU")}</dd>
          </div>
          {delivery.unknown > 0 && (
            <div>
              <dt>Без подтверждения</dt>
              <dd>{delivery.unknown.toLocaleString("ru-RU")}</dd>
            </div>
          )}
        </dl>
      )}
    </>
  );
}
async function request<T>(
  projectId: string,
  path = "",
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(
    `/api/broadcasts${path}${path.includes("?") ? "&" : "?"}projectId=${encodeURIComponent(projectId)}`,
    {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    },
  );
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error ?? "Не удалось сохранить рассылку.");
  return result;
}

function BroadcastForm({
  item,
  legacyDraft,
  onSave,
  onClose,
}: {
  item: Broadcast | null;
  legacyDraft?: Pick<BroadcastInput, "name" | "text">;
  onSave(item: Broadcast): void;
  onClose(): void;
}) {
  const { bots, botsLoading, botsError } = useWorkspace();
  const project = useEditor((s) => s.remote!.project);
  const [name, setName] = useState(item?.name ?? legacyDraft?.name ?? ""),
    [text, setText] = useState(item?.text ?? legacyDraft?.text ?? "");
  const [selected, setSelected] = useState(item?.botIds ?? []);
  const [scheduled, setScheduled] = useState(item?.scheduledAt != null);
  const [when, setWhen] = useState(
    localDate(item?.scheduledAt ?? Date.now() + 3600000),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const immediate =
        (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
        "send";
      const scheduledAt =
        scheduled && !immediate ? new Date(when).getTime() : null;
      if (
        scheduled &&
        !immediate &&
        (!Number.isFinite(scheduledAt) || scheduledAt! <= Date.now())
      )
        throw new Error("Выберите дату в будущем.");
      const body: BroadcastInput & { revision?: number } = {
        name,
        text,
        botIds: selected,
        scheduledAt,
      };
      if (item) body.revision = item.revision;
      let result = await request<{ broadcast: Broadcast }>(
        project.id,
        item ? `/${item.id}` : "",
        { method: item ? "PATCH" : "POST", body: JSON.stringify(body) },
      );
      if (immediate)
        result = await request<{ broadcast: Broadcast }>(
          project.id,
          `/${result.broadcast.id}/start`,
          {
            method: "POST",
            body: JSON.stringify({ revision: result.broadcast.revision }),
          },
        );
      onSave(result.broadcast);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Не удалось сохранить рассылку.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="broadcast-edit-form" onSubmit={save}>
      <header className="panel-heading">
        <h3>{item ? "Редактировать рассылку" : "Новая рассылка"}</h3>
        <IconButton label="Закрыть рассылку" onClick={onClose} disabled={busy}>
          <X size={17} />
        </IconButton>
      </header>
      <fieldset disabled={busy}>
        <div className="field">
          <label htmlFor="broadcast-name">Название</label>
          <input
            id="broadcast-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            required
            autoFocus
            placeholder="Например, приглашение на урок"
          />
        </div>
        <div className="field">
          {item?.source ? (
            <>
              <span className="field-label">Содержимое блока</span>
              <p className="broadcast-source-caption">
                «{item.source.blockTitle || "Сообщение"}» ·{" "}
                {item.source.documentTitle}
              </p>
              <BroadcastMessage message={item} />
              <p className="field-caption">
                Содержимое сохранено на момент создания рассылки.
              </p>
            </>
          ) : (
            <>
              <label htmlFor="broadcast-text">Текст сообщения</label>
              <textarea
                id="broadcast-text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={messageTextLimit}
                rows={8}
                placeholder="Введите сообщение"
              />
              <span className="field-caption text-count">
                {text.length} / {messageTextLimit}
              </span>
            </>
          )}
        </div>
        <div className="field">
          <span className="field-label" id="broadcast-bots-label">
            Боты
          </span>
          {botsLoading ? (
            <p className="field-caption">Загружаем ботов…</p>
          ) : botsError ? (
            <p className="form-error">{botsError}</p>
          ) : bots.bots.length ? (
            <div
              className="broadcast-bot-options"
              role="group"
              aria-labelledby="broadcast-bots-label"
            >
              {bots.bots.map((bot) => (
                <label key={bot.id} className="broadcast-bot-option">
                  <input
                    type="checkbox"
                    checked={selected.includes(bot.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, bot.id]
                          : selected.filter((id) => id !== bot.id),
                      )
                    }
                  />
                  <span>
                    {bot.name}
                    <small>@{bot.username}</small>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="field-caption">
              В проекте пока нет ботов.{" "}
              <Link href="/bots">Подключить бота</Link>
            </p>
          )}
        </div>
        <p className="field-caption">
          Получатели — все пользователи выбранных ботов, запустившие их в
          Flowbot. Отписавшиеся через /stop исключены. Подключение бота не
          переносит прежнюю базу подписчиков.
        </p>
        <label className="schedule-toggle">
          <input
            type="checkbox"
            checked={scheduled}
            disabled={!project.permissions.publish}
            onChange={(e) => setScheduled(e.target.checked)}
          />
          Запланировать
        </label>
        {scheduled && (
          <div className="field">
            <label htmlFor="broadcast-schedule">Дата и время</label>
            <input
              id="broadcast-schedule"
              type="datetime-local"
              value={when}
              min={localDate(Date.now())}
              onChange={(e) => setWhen(e.target.value)}
              required
              disabled={!project.permissions.publish}
            />
            <span className="field-caption">
              Часовой пояс: {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </span>
          </div>
        )}
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="broadcast-form-actions">
        <button
          className="button"
          type="button"
          onClick={onClose}
          disabled={busy}
        >
          Отмена
        </button>
        <button
          className={`button ${scheduled ? "button-dark" : ""}`}
          type="submit"
          value="save"
          disabled={busy || !name.trim()}
        >
          {busy ? <LoaderCircle size={15} className="spin" /> : null}
          {scheduled ? "Запланировать отправку" : "Сохранить черновик"}
        </button>
        {!scheduled && project.permissions.publish && (
          <button
            className="button button-dark"
            type="submit"
            value="send"
            disabled={busy || !name.trim() || !selected.length}
          >
            <Send size={15} /> Отправить сейчас
          </button>
        )}
      </div>
      <p className="field-caption">
        {scheduled
          ? "Отправка начнётся автоматически в выбранное время."
          : "Черновик сохраняется без отправки. «Отправить сейчас» запускает рассылку выбранным получателям."}
      </p>
    </form>
  );
}

export function BroadcastsPage({
  selectedId,
  editing = false,
}: {
  selectedId?: string;
  editing?: boolean;
}) {
  const router = useRouter();
  const project = useEditor((s) => s.remote!.project);
  const userId = useEditor((s) => s.remote!.user.id);
  const legacyKey = `flowbot:broadcast-draft:v1:${userId}:${project.id}`;
  const [legacyDraft, setLegacyDraft] = useState<Pick<
    BroadcastInput,
    "name" | "text"
  > | null>(null);
  const { bots, notify } = useWorkspace();
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState<BroadcastState | "all">("all");
  const [data, setData] = useState<BroadcastList | null>(null),
    [error, setError] = useState("");
  const [loading, setLoading] = useState(true),
    [more, setMore] = useState(false),
    [reload, setReload] = useState(0);
  const [selection, setSelection] = useState<{
    item: Broadcast | null;
    editing: boolean;
    legacy?: boolean;
  } | null>(null);
  const [menu, setMenu] = useState<string | null>(null),
    [menuAbove, setMenuAbove] = useState(false),
    [busy, setBusy] = useState<string | null>(null),
    [deleting, setDeleting] = useState<Broadcast | null>(null);
  const generation = useRef(0),
    params = `?state=${filter}&q=${encodeURIComponent(query)}`;
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => {
    detailRef.current?.scrollTo({ top: 0 });
  }, [selection?.item?.id, selection?.editing]);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    request<{ broadcast: Broadcast }>(
      project.id,
      `/${encodeURIComponent(selectedId)}`,
      { signal: controller.signal },
    )
      .then(({ broadcast }) =>
        setSelection({
          item: broadcast,
          editing: editing && project.permissions.edit && canEdit(broadcast),
        }),
      )
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [project.id, project.permissions.edit, selectedId, editing]);
  useEffect(() => {
    setLegacyDraft(null);
    try {
      const raw = localStorage.getItem(legacyKey);
      if (!raw || localStorage.getItem(`${legacyKey}:migrated`)) return;
      const draft = JSON.parse(raw);
      if (
        draft?.schemaVersion === 1 &&
        typeof draft.name === "string" &&
        typeof draft.text === "string"
      )
        setLegacyDraft({
          name: draft.name.slice(0, 120),
          text: draft.text.slice(0, messageTextLimit),
        });
    } catch {
      /* Local drafts are optional; server data remains available. */
    }
  }, [legacyKey]);
  useEffect(() => {
    const version = ++generation.current,
      controller = new AbortController();
    setLoading(true);
    setMore(false);
    setError("");
    setMenu(null);
    const timer = setTimeout(
      () => {
        request<BroadcastList>(project.id, params, {
          signal: controller.signal,
        })
          .then((result) => {
            if (version === generation.current) setData(result);
          })
          .catch((error) => {
            if (!controller.signal.aborted) setError(error.message);
          })
          .finally(() => {
            if (version === generation.current) setLoading(false);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [project.id, params, query, reload]);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    const timer = setInterval(async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const version = generation.current;
        const page = await request<BroadcastList>(project.id, params, {
          signal: controller.signal,
        });
        const selected = selectionRef.current;
        const detail =
          selected?.item && !selected.editing
            ? await request<{ broadcast: Broadcast }>(
                project.id,
                `/${selected.item.id}`,
                { signal: controller.signal },
              )
            : null;
        if (controller.signal.aborted || version !== generation.current) return;
        setData((current) =>
          current && current.items.length > page.items.length
            ? {
                ...page,
                items: [
                  ...page.items,
                  ...current.items.filter(
                    (item) => !page.items.some((row) => row.id === item.id),
                  ),
                ],
                nextCursor: current.nextCursor,
              }
            : page,
        );
        if (detail)
          setSelection((current) =>
            current?.item?.id === detail.broadcast.id && !current.editing
              ? { item: detail.broadcast, editing: false }
              : current,
          );
      } catch {
        /* Preserve the last data on transient network errors. */
      } finally {
        pending = false;
      }
    }, 3000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [project.id, params]);
  useEffect(() => {
    if (!menu) return;
    function close(event: PointerEvent) {
      if (
        event.target instanceof Element &&
        !event.target.closest(".broadcast-menu-wrap")
      )
        setMenu(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenu(null);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  async function loadMore() {
    if (!data?.nextCursor || more) return;
    const version = generation.current;
    setMore(true);
    try {
      const result = await request<BroadcastList>(
        project.id,
        `${params}&cursor=${encodeURIComponent(data.nextCursor)}`,
      );
      if (version === generation.current)
        setData((current) => ({
          ...result,
          items: [...(current?.items ?? []), ...result.items],
        }));
    } catch (error) {
      if (version === generation.current)
        setError(
          error instanceof Error
            ? error.message
            : "Не удалось загрузить список.",
        );
    } finally {
      if (version === generation.current) setMore(false);
    }
  }
  async function action(item: Broadcast, action: "stop" | "delete") {
    setBusy(item.id);
    setMenu(null);
    setError("");
    try {
      const result = await request<{ broadcast?: Broadcast }>(
        project.id,
        `/${item.id}${action === "stop" ? "/stop" : ""}`,
        {
          method: action === "stop" ? "POST" : "DELETE",
          body: JSON.stringify({ revision: item.revision }),
        },
      );
      if (selection?.item?.id === item.id)
        setSelection(
          result.broadcast ? { item: result.broadcast, editing: false } : null,
        );
      setDeleting(null);
      setReload((value) => value + 1);
      notify(action === "stop" ? "Рассылка остановлена" : "Рассылка удалена");
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Не удалось изменить рассылку.",
      );
      setDeleting(null);
    } finally {
      setBusy(null);
    }
  }
  const item = selection?.item;
  return (
    <>
      <div className="section-toolbar">
        <h2>
          <Mail size={16} />
          Рассылки
        </h2>
        <span className="section-count">{data?.counts.all ?? 0}</span>
      </div>
      <div
        className={`broadcasts-workarea ${selection ? "has-broadcast-selection" : ""}`}
      >
        <section className="broadcast-list-panel" aria-label="Список рассылок">
          <div className="broadcast-list-tools">
            <div className="list-search">
              <Search size={17} />
              <input
                aria-label="Поиск рассылки"
                placeholder="Поиск рассылки"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                maxLength={120}
              />
            </div>
            {project.permissions.edit && (
              <button
                className="button button-dark"
                onClick={() => {
                  setMenu(null);
                  setSelection({ item: null, editing: true });
                }}
              >
                <Plus size={16} />
                Создать рассылку
              </button>
            )}
          </div>
          <div
            className="broadcast-filters"
            role="group"
            aria-label="Статус рассылки"
          >
            {filters.map(({ state, label }) => (
              <button
                key={state}
                aria-pressed={filter === state}
                className={filter === state ? "active" : ""}
                onClick={() => setFilter(state)}
              >
                {label}
                <span>{data?.counts[state] ?? 0}</span>
              </button>
            ))}
          </div>
          <p className="broadcast-availability">
            Отправляйте сообщения пользователям выбранных ботов сразу или по
            расписанию.
          </p>
          {legacyDraft && project.permissions.edit && (
            <div className="broadcast-legacy-draft">
              <span>В этом браузере сохранён прежний черновик.</span>
              <button
                className="button"
                onClick={() =>
                  setSelection({ item: null, editing: true, legacy: true })
                }
              >
                Открыть черновик
              </button>
            </div>
          )}
          {error && (
            <div className="page-error" role="alert">
              <p>{error}</p>
              <button
                className="button"
                onClick={() => setReload((value) => value + 1)}
              >
                Обновить список
              </button>
            </div>
          )}
          {loading ? (
            <div className="page-loading" role="status">
              <LoaderCircle size={18} className="spin" />
              Загружаем рассылки
            </div>
          ) : !error && !data?.items.length ? (
            <div className="broadcast-empty">
              <Mail size={30} />
              <h3>
                {query || filter !== "all"
                  ? "Рассылки не найдены"
                  : "Пока нет рассылок"}
              </h3>
              <p>
                {query || filter !== "all"
                  ? "Попробуйте другое название или статус."
                  : "Создайте рассылку, чтобы сохранить сообщение и выбрать ботов."}
              </p>
            </div>
          ) : (
            <div className="broadcast-rows">
              {data?.items.map((row) => (
                <div
                  key={row.id}
                  className={`broadcast-row ${item?.id === row.id ? "selected" : ""}`}
                >
                  <button
                    className="broadcast-row-main"
                    onClick={() => {
                      setSelection({ item: row, editing: false });
                      setMenu(null);
                    }}
                  >
                    <span className={`broadcast-row-icon status-${row.state}`}>
                      {row.state === "sent" ? (
                        <Check size={17} />
                      ) : row.state === "error" ? (
                        <CircleAlert size={17} />
                      ) : row.state === "stopped" ? (
                        <Square size={15} />
                      ) : (
                        <Mail size={17} />
                      )}
                    </span>
                    <span className="broadcast-row-copy">
                      <strong>{row.name}</strong>
                      <span>
                        <span>{row.author}</span>
                        <span>{date(row.scheduledAt ?? row.createdAt)}</span>
                        {row.recipientCount !== null &&
                        row.delivery?.startedAt != null ? (
                          <span>
                            <Users size={12} />
                            {row.recipientCount.toLocaleString("ru-RU")}
                          </span>
                        ) : (
                          <span>{botCount(row.botIds.length)}</span>
                        )}
                      </span>
                    </span>
                    <Status state={row.state} />
                  </button>
                  <div className="broadcast-menu-wrap">
                    <IconButton
                      label={`Действия рассылки «${row.name}»`}
                      disabled={busy === row.id}
                      aria-expanded={menu === row.id}
                      aria-haspopup="menu"
                      onClick={(event) => {
                        const trigger =
                          event.currentTarget.getBoundingClientRect();
                        const panel = event.currentTarget
                          .closest(".broadcast-list-panel")
                          ?.getBoundingClientRect();
                        setMenuAbove(
                          Boolean(
                            panel &&
                            panel.bottom - trigger.bottom < 140 &&
                            trigger.top - panel.top > 140,
                          ),
                        );
                        setMenu(menu === row.id ? null : row.id);
                      }}
                    >
                      <MoreHorizontal size={19} />
                    </IconButton>
                    {menu === row.id && (
                      <div
                        className={`broadcast-row-menu ${menuAbove ? "opens-up" : ""}`}
                        role="menu"
                        aria-label={`Действия: ${row.name}`}
                      >
                        <button
                          role="menuitem"
                          disabled={!project.permissions.edit || !canEdit(row)}
                          onClick={() => {
                            setSelection({ item: row, editing: true });
                            setMenu(null);
                          }}
                        >
                          <Pencil size={15} />
                          Редактировать
                        </button>
                        <button
                          role="menuitem"
                          disabled={
                            !project.permissions.publish ||
                            !["draft", "scheduled", "processing"].includes(
                              row.state,
                            )
                          }
                          onClick={() => void action(row, "stop")}
                        >
                          <Square size={14} />
                          Остановить
                        </button>
                        <button
                          role="menuitem"
                          className="danger-action"
                          disabled={
                            !project.permissions.edit ||
                            row.state === "processing"
                          }
                          onClick={() => {
                            setDeleting(row);
                            setMenu(null);
                          }}
                        >
                          <Trash2 size={15} />
                          Удалить
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {!loading && data?.nextCursor && (
            <div className="broadcast-load-more">
              <button
                className="button"
                disabled={more}
                onClick={() => void loadMore()}
              >
                {more && <LoaderCircle size={15} className="spin" />}Показать
                ещё
              </button>
            </div>
          )}
        </section>
        <aside
          ref={detailRef}
          className={`broadcast-detail ${selection ? "is-open" : ""}`}
          aria-label="Сведения о рассылке"
        >
          {selection?.editing ? (
            <BroadcastForm
              key={`${item?.id ?? "new"}:${item?.revision ?? 0}:${Boolean(selection.legacy)}`}
              item={item ?? null}
              legacyDraft={
                selection.legacy ? (legacyDraft ?? undefined) : undefined
              }
              onClose={() => {
                setSelection(null);
                if (selectedId) router.replace("/broadcasts");
              }}
              onSave={(saved) => {
                if (selection.legacy) {
                  setLegacyDraft(null);
                  try {
                    localStorage.setItem(`${legacyKey}:migrated`, saved.id);
                  } catch {
                    /* The original draft stays intact. */
                  }
                }
                setSelection({ item: saved, editing: false });
                setReload((value) => value + 1);
                notify("Рассылка сохранена");
                if (selectedId)
                  router.replace(
                    `/broadcasts?broadcast=${encodeURIComponent(saved.id)}`,
                  );
              }}
            />
          ) : item ? (
            <>
              <header className="panel-heading">
                <h3>Рассылка</h3>
                <IconButton
                  label="Закрыть рассылку"
                  onClick={() => setSelection(null)}
                >
                  <X size={17} />
                </IconButton>
              </header>
              <div className="broadcast-detail-body">
                <h3>{item.name}</h3>
                <Status state={item.state} />
                <Delivery item={item} />
                <dl>
                  {item.source && (
                    <div>
                      <dt>Из блока</dt>
                      <dd>
                        {item.source.blockTitle || "Сообщение"} ·{" "}
                        {item.source.documentTitle}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>Создал</dt>
                    <dd>{item.author}</dd>
                  </div>
                  <div>
                    <dt>Создана</dt>
                    <dd>{date(item.createdAt)}</dd>
                  </div>
                  {item.scheduledAt !== null && (
                    <div>
                      <dt>
                        <CalendarClock size={14} />
                        Запланирована
                      </dt>
                      <dd>{date(item.scheduledAt)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Боты</dt>
                    <dd>
                      {item.botIds
                        .map(
                          (id) =>
                            bots.bots.find((bot) => bot.id === id)?.name ??
                            "Недоступный бот",
                        )
                        .join(", ") || "Не выбраны"}
                    </dd>
                  </div>
                </dl>
                <h4>Сообщение</h4>
                <BroadcastMessage message={item} />
                {project.permissions.edit && canEdit(item) && (
                  <button
                    className="button"
                    onClick={() => setSelection({ item, editing: true })}
                  >
                    <Pencil size={15} />
                    Редактировать
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="broadcast-detail-empty">
              <Mail size={38} />
              <h3>Выберите рассылку</h3>
              <p>Здесь появятся сообщение и настройки.</p>
            </div>
          )}
        </aside>
      </div>
      {deleting && (
        <Dialog
          title="Удалить рассылку?"
          onClose={() => {
            if (!busy) setDeleting(null);
          }}
        >
          <div className="dialog-content">
            <p className="dialog-description">
              «{deleting.name}» исчезнет из списка рассылок.
            </p>
            <div className="dialog-actions">
              <button
                className="button"
                disabled={Boolean(busy)}
                onClick={() => setDeleting(null)}
              >
                Отмена
              </button>
              <button
                className="button button-dark"
                disabled={Boolean(busy)}
                onClick={() => void action(deleting, "delete")}
              >
                {busy && <LoaderCircle size={15} className="spin" />}Удалить
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
