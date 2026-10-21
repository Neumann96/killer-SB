"use client";

import { useEffect, useState } from "react";
import { useEditor } from "@/lib/editor-store";
import {
  Check,
  CheckCheck,
  ChevronDown,
  Info,
  Save,
  Send,
  Users,
} from "lucide-react";

const bots = [
  {
    id: "school",
    name: "Основной бот",
    username: "@school_demo_bot",
    count: 1280,
    interested: 420,
    excluded: 38,
  },
  {
    id: "course",
    name: "Бот курса",
    username: "@course_demo_bot",
    count: 860,
    interested: 210,
    excluded: 22,
  },
  {
    id: "events",
    name: "Бот мероприятий",
    username: "@events_demo_bot",
    count: 510,
    interested: 140,
    excluded: 14,
  },
];
export function Broadcasts({ notify }: { notify: (message: string) => void }) {
  const key = useEditor((state) =>
    state.remote
      ? `flowbot:broadcast-draft:v1:${state.remote.user.id}:${state.remote.project.id}`
      : "killer-sb:broadcast-draft:v1",
  );
  const [name, setName] = useState("Приглашение на открытый урок");
  const [text, setText] = useState(
    "Привет, {first_name}!\n\nВ эту пятницу встречаемся на открытом уроке. Покажем, как устроено обучение, и ответим на вопросы.\n\nБудем рады видеть тебя.",
  );
  const [selected, setSelected] = useState(["school", "course"]);
  const [segment, setSegment] = useState("all");
  const [exclude, setExclude] = useState(true);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const data: unknown = JSON.parse(raw);
      if (typeof data !== "object" || data === null) return;
      const draft = data as Record<string, unknown>;
      if (
        draft.schemaVersion !== 1 ||
        typeof draft.name !== "string" ||
        typeof draft.text !== "string" ||
        !Array.isArray(draft.selected) ||
        typeof draft.exclude !== "boolean" ||
        !["all", "interested"].includes(String(draft.segment))
      )
        return;
      setName(draft.name.slice(0, 100));
      setText(draft.text.slice(0, 4096));
      setSelected(
        draft.selected.filter(
          (id): id is string =>
            typeof id === "string" && bots.some((bot) => bot.id === id),
        ),
      );
      setSegment(String(draft.segment));
      setExclude(draft.exclude);
    } catch {
      notify("Не удалось открыть черновик рассылки в этом браузере.");
    }
  }, [notify, key]);
  const included = bots.filter((bot) => selected.includes(bot.id));
  const count = included.reduce(
    (sum, bot) =>
      sum +
      (segment === "all" ? bot.count : bot.interested) -
      (exclude ? bot.excluded : 0),
    0,
  );
  function save() {
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          schemaVersion: 1,
          name,
          text,
          selected,
          segment,
          exclude,
        }),
      );
      notify("Черновик рассылки сохранён в браузере");
    } catch {
      notify("Браузер не сохранил черновик. Проверьте доступ к хранилищу.");
    }
  }
  return (
    <div className="broadcast-page">
      <div className="broadcast-title">
        <div>
          <span className="eyebrow">РАССЫЛКИ</span>
          <h1>
            Нужное сообщение.
            <br />
            <span>Нужным людям.</span>
          </h1>
          <p>Соберите аудиторию и посмотрите, как будет выглядеть сообщение.</p>
        </div>
        <span className="demo-label">Тестовые данные</span>
      </div>
      <div className="broadcast-grid">
        <section className="broadcast-form">
          <div className="form-section">
            <span className="section-number">01</span>
            <div className="section-content">
              <h2>Сообщение</h2>
              <div className="field">
                <label htmlFor="broadcast-name">Название рассылки</label>
                <input
                  id="broadcast-name"
                  maxLength={100}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="broadcast-text">Текст сообщения</label>
                <textarea
                  id="broadcast-text"
                  maxLength={4096}
                  rows={7}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                />
              </div>
            </div>
          </div>
          <div className="form-section">
            <span className="section-number">02</span>
            <div className="section-content">
              <h2>Аудитория</h2>
              <p className="section-description">
                Отдельная подписка для каждого бота.
              </p>
              <div className="bot-options">
                {bots.map((bot) => (
                  <label
                    className={`bot-option ${selected.includes(bot.id) ? "checked" : ""}`}
                    key={bot.id}
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(bot.id)}
                      onChange={() =>
                        setSelected(
                          selected.includes(bot.id)
                            ? selected.filter((id) => id !== bot.id)
                            : [...selected, bot.id],
                        )
                      }
                    />
                    <span className="custom-check">
                      {selected.includes(bot.id) && <Check size={12} />}
                    </span>
                    <span>
                      <strong>{bot.name}</strong>
                      <small>{bot.username}</small>
                    </span>
                    <span className="bot-count">
                      {bot.count.toLocaleString("ru-RU")}
                    </span>
                  </label>
                ))}
              </div>
              <div className="field">
                <label htmlFor="segment">Сегмент</label>
                <div className="select-wrap">
                  <select
                    id="segment"
                    value={segment}
                    onChange={(event) => setSegment(event.target.value)}
                  >
                    <option value="all">Все подписчики</option>
                    <option value="interested">С меткой «Интерес»</option>
                  </select>
                  <ChevronDown size={14} />
                </div>
              </div>
              <label className="exclude-option">
                <input
                  type="checkbox"
                  checked={exclude}
                  onChange={(event) => setExclude(event.target.checked)}
                />
                Исключить уже записавшихся
              </label>
            </div>
          </div>
          <div className="broadcast-actions">
            <button className="button button-dark" onClick={save}>
              <Save size={15} />
              Сохранить черновик
            </button>
            <span>Локально, в этом браузере</span>
          </div>
        </section>
        <aside className="broadcast-preview">
          <span className="eyebrow">ГЛАЗАМИ ПОДПИСЧИКА</span>
          <div className="preview-chat">
            <div className="phone-header">
              <span className="telegram-avatar">
                <Send size={18} />
              </span>
              <div>
                <strong>Ваш Telegram-бот</strong>
                <small>Предпросмотр</small>
              </div>
            </div>
            <div className="preview-chat-body">
              <span className="chat-date">Сегодня</span>
              <div className="chat-bubble">
                {text.replaceAll("{first_name}", "Александр")}
                <span className="chat-meta">
                  12:00 <CheckCheck size={13} />
                </span>
              </div>
            </div>
          </div>
          <div className="audience-total">
            <span>
              <Users size={16} />
              Получателей
            </span>
            <strong>{count.toLocaleString("ru-RU")}</strong>
            <small>
              в {included.length} тестовых ботах · синтетическая аудитория
            </small>
          </div>
          <div className="panel-note">
            <Info size={16} />
            <p>
              Сейчас можно подготовить черновик. Настоящая отправка появится
              после подключения Telegram.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
