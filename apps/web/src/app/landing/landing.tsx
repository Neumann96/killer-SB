"use client";

import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Code2,
  Command,
  FileImage,
  GitBranch,
  Globe2,
  History,
  Layers3,
  Menu,
  MessageCircle,
  MousePointer2,
  Play,
  Plus,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import s from "./landing.module.css";

// Working copy lives here so it can be edited without changing the visual system.
const navigation = [
  { href: "#possibilities", label: "Возможности" },
  { href: "#how-it-works", label: "Как это работает" },
  { href: "#platform", label: "Платформа" },
  { href: "#faq", label: "Вопросы" },
];

const surfaces: {
  name: string;
  eyebrow: string;
  title: string;
  description: string;
  bullets: string[];
  icon: LucideIcon;
  href: string;
}[] = [
  {
    name: "Конструктор",
    eyebrow: "ВИЗУАЛЬНЫЙ РЕДАКТОР",
    title: "Сначала идея.\nПотом — просто блоки.",
    description:
      "Вся логика перед глазами: от первого сообщения до нужного действия. Соединяйте блоки и собирайте свой путь для каждого подписчика.",
    bullets: [
      "Сообщения, условия и задержки на одной схеме",
      "Кнопки, вложения и форматирование текста",
      "Автосохранение и личная история действий",
    ],
    icon: Workflow,
    href: "/",
  },
  {
    name: "Рассылки",
    eyebrow: "ВАШЕ СООБЩЕНИЕ ВОВРЕМЯ",
    title: "Нужные слова.\nВ нужный момент.",
    description:
      "Готовьте сообщения, выбирайте ботов и планируйте отправку. Состояние кампании и её прогресс остаются в одном понятном списке.",
    bullets: [
      "Отправка сейчас или по расписанию",
      "Текст, медиа и интерактивные кнопки",
      "Управление и журнал состояния кампаний",
    ],
    icon: Send,
    href: "/broadcasts",
  },
  {
    name: "Telegram",
    eyebrow: "НА СВЯЗИ С АУДИТОРИЕЙ",
    title: "Ваш бот.\nВаши правила.",
    description:
      "Подключайте Telegram-ботов к проекту и выбирайте сценарий для каждого. Контент и логика живут в Flowbot, общение — в привычном мессенджере.",
    bullets: [
      "Подключение токеном из BotFather",
      "Свои команды запуска сценария",
      "Несколько ботов в одном проекте",
    ],
    icon: Bot,
    href: "/bots",
  },
  {
    name: "Код",
    eyebrow: "КОГДА НУЖНО ЧУТЬ БОЛЬШЕ",
    title: "Простая схема.\nГибкая логика.",
    description:
      "Дополняйте сценарий переменными, вычислениями и условиями. Для нестандартных задач есть редактор кода и методы Telegram API.",
    bullets: [
      "Переменные и персональные сообщения",
      "Условия, циклы и работа со списками",
      "Telegram API внутри сценария",
    ],
    icon: Code2,
    href: "/",
  },
];

const questions = [
  {
    title: "Что такое Flowbot?",
    answer:
      "Flowbot — платформа для создания воронок и рассылок в Telegram. Вы собираете сценарий из связанных блоков, готовите сообщения и подключаете своего бота. Дальше бот ведёт диалог по заданной вами логике.",
  },
  {
    title: "Нужно ли уметь программировать?",
    answer:
      "Базовый сценарий можно собрать визуально: добавить сообщение, кнопки, условие или задержку и соединить блоки. Редактор кода пригодится, когда понадобится более сложная логика.",
  },
  {
    title: "Можно подключить уже существующего бота?",
    answer:
      "Да, для подключения используется токен из BotFather. Если бот работает в другом сервисе, переключение обработки сообщений нужно выполнить осознанно — один бот не должен одновременно обслуживаться двумя системами.",
  },
  {
    title: "Можно работать над проектом вместе?",
    answer:
      "В проект можно добавлять участников и назначать права. Каждый работает со своими блоками, видит общие изменения и сохраняет личную историю действий.",
  },
];

function Brand({ small = false }: { small?: boolean }) {
  return (
    <a
      className={`${s.brand} ${small ? s.brandSmall : ""}`}
      href="#top"
      aria-label="flowbot — наверх"
    >
      {/* The existing vector brand stays local and is shared with the product. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/flowbot-mark-transparent.svg"
        width="34"
        height="34"
        alt=""
      />
      <span>
        flowbot<span className={s.brandDot}>.</span>
      </span>
    </a>
  );
}

function PrimaryLink({
  children,
  href = "/",
  className = "",
}: {
  children: React.ReactNode;
  href?: string;
  className?: string;
}) {
  return (
    <a className={`${s.primaryButton} ${className}`} href={href}>
      {children}
      <ArrowRight size={17} />
    </a>
  );
}

function IconTile({
  icon: Icon,
  tone = "mint",
}: {
  icon: LucideIcon;
  tone?: "mint" | "blue" | "purple" | "rose";
}) {
  return (
    <span className={`${s.iconTile} ${s[tone]}`}>
      <Icon size={23} strokeWidth={1.7} />
    </span>
  );
}

function Sparkline({ blue = false }: { blue?: boolean }) {
  return (
    <svg
      className={s.sparkline}
      viewBox="0 0 110 32"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M1 25 8 22 14 24 21 14 29 18 35 12 43 17 48 8 55 12 61 7 69 12 75 5 83 8 90 3 97 6 109 2"
        stroke={blue ? "#2e69ef" : "#0eb890"}
        strokeWidth="1.8"
      />
      <path
        d="M1 25 8 22 14 24 21 14 29 18 35 12 43 17 48 8 55 12 61 7 69 12 75 5 83 8 90 3 97 6 109 2V32H1Z"
        fill={blue ? "#2e69ef0c" : "#0eb8900c"}
      />
    </svg>
  );
}

function FlowScene({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`${s.flowScene} ${compact ? s.flowCompact : ""}`}
      aria-hidden="true"
    >
      <div className={s.sceneGrid} />
      <svg className={s.connections} viewBox="0 0 560 340" fill="none">
        <path
          d="M128 80C128 119 275 98 275 143M275 202C275 247 130 214 130 269M275 202C275 248 426 215 426 269"
          className={s.connectionBase}
        />
        <path
          d="M128 80C128 119 275 98 275 143M275 202C275 247 130 214 130 269M275 202C275 248 426 215 426 269"
          className={s.connectionPulse}
        />
      </svg>
      <div className={`${s.sceneNode} ${s.nodeStart}`}>
        <span className={s.nodeLabel}>
          <Zap size={13} />
          Старт
        </span>
        <strong>/start</strong>
        <i />
      </div>
      <div className={`${s.sceneNode} ${s.nodeMessage}`}>
        <span className={s.nodeLabel}>
          <MessageCircle size={13} />
          Знакомство
        </span>
        <strong>Привет! Давайте начнём 👋</strong>
        <div className={s.nodeButton}>
          Мне интересно
          <ChevronRight size={11} />
        </div>
        <i />
      </div>
      <div className={`${s.sceneNode} ${s.nodeDelay}`}>
        <span className={s.nodeLabel}>
          <Clock3 size={13} />
          Пауза
        </span>
        <strong>Подождать 30 минут</strong>
      </div>
      <div className={`${s.sceneNode} ${s.nodeAction}`}>
        <span className={s.nodeLabel}>
          <Check size={13} />
          Действие
        </span>
        <strong>Добавить метку</strong>
      </div>
      <div className={s.sceneCursor}>
        <MousePointer2 size={17} fill="#2563eb" />
        <span>Вы</span>
      </div>
    </div>
  );
}

function AutomationBadge() {
  const badgeRef = useRef<HTMLDivElement>(null);
  return (
    <div
      className={s.badgeStage}
      onPointerMove={(event) => {
        if (
          event.pointerType !== "mouse" ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
        )
          return;
        const bounds = event.currentTarget.getBoundingClientRect();
        badgeRef.current?.style.setProperty(
          "--tilt-x",
          `${-(event.clientY - bounds.top - bounds.height / 2) / 95}deg`,
        );
        badgeRef.current?.style.setProperty(
          "--tilt-y",
          `${(event.clientX - bounds.left - bounds.width / 2) / 70}deg`,
        );
      }}
      onPointerLeave={() => {
        badgeRef.current?.style.setProperty("--tilt-x", "0deg");
        badgeRef.current?.style.setProperty("--tilt-y", "0deg");
      }}
    >
      <svg
        className={s.lanyard}
        viewBox="0 0 320 230"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M95-60C168 35 45 72 105 178L165 208"
          stroke="#17202f"
          strokeWidth="8"
        />
        <path
          d="M95-60C168 35 45 72 105 178L165 208"
          stroke="#f6faf9"
          strokeWidth="2"
        />
      </svg>
      <div className={s.badgeSwing}>
        <div className={s.badge} ref={badgeRef}>
          <div className={s.badgeClip} />
          <div className={s.badgeHole} />
          <div className={s.badgeInside}>
            <div className={s.badgeMeta}>
              <span>AUTOMATION ID · #0001</span>
              <span className={s.verified}>НА СВЯЗИ</span>
            </div>
            <div className={s.badgeArt}>
              <FlowScene compact />
              <span className={s.badgeArtLabel}>
                <span className={s.liveDot} />
                ВАШ СЦЕНАРИЙ РАБОТАЕТ
              </span>
            </div>
            <span className={s.microLabel}>ВАШ ПОМОЩНИК · TELEGRAM + FLOW</span>
            <h2>
              flowbot<span className={s.brandDot}>.</span>
            </h2>
            <p className={s.badgeQuote}>
              «Вы придумываете. Я соединяю сообщения, действия и людей».
            </p>
            <div className={s.activityTitle}>
              <span />В ПОТОКЕ
              <span />
            </div>
            <div className={s.activityRow}>
              <span className={s.activityIcon}>
                <MessageCircle size={12} />
              </span>
              <span>
                Первое сообщение <b>отправлено</b>
              </span>
              <small>сейчас</small>
            </div>
            <div className={s.activityRow}>
              <span className={`${s.activityIcon} ${s.mint}`}>
                <GitBranch size={12} />
              </span>
              <span>
                Подписчик выбрал <b>свой путь</b>
              </span>
              <small>1 мин</small>
            </div>
            <div className={s.activityRow}>
              <span className={`${s.activityIcon} ${s.purple}`}>
                <Clock3 size={12} />
              </span>
              <span>
                Следующий шаг <b>запланирован</b>
              </span>
              <small>2 мин</small>
            </div>
            <div className={s.badgeBottom}>
              <span className={s.liveDot} />В ДЕЛЕ · ВОРОНКИ · РАССЫЛКИ
              <span className={s.barcode} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ProductPreview({ active }: { active: number }) {
  return (
    <div className={s.previewWindow}>
      <div className={s.windowBar}>
        <span className={s.windowDots}>
          <i />
          <i />
          <i />
        </span>
        <span>
          <span className={s.liveDot} />
          flowbot / {surfaces[active].name.toLowerCase()}
        </span>
        <span className={s.previewDemo}>ДЕМО</span>
      </div>
      <div className={s.previewContent} key={active}>
        <aside className={s.previewRail}>
          <span className={s.previewF}>
            f<span>•</span>
          </span>
          {[Workflow, Send, Bot, Code2].map((Icon, index) => (
            <span key={index} className={active === index ? s.railActive : ""}>
              <Icon size={16} />
            </span>
          ))}
          <span className={s.railBottom}>
            <Users size={15} />
          </span>
        </aside>
        {active === 0 && (
          <div className={s.editorPreview}>
            <div className={s.previewToolbar}>
              <span>
                Мой первый сценарий
                <ChevronDown size={10} />
              </span>
              <span>
                <Check size={11} />
                Сохранено
              </span>
              <span className={s.miniLaunch}>
                <Play size={10} />
                Запустить
              </span>
            </div>
            <FlowScene />
            <div className={s.canvasControls}>
              <Plus size={13} />
              <span>−</span>
              <span>100%</span>
            </div>
            <div className={s.sheetTabs}>
              <span>Основной сценарий</span>
              <Plus size={12} />
            </div>
          </div>
        )}
        {active === 1 && (
          <div className={s.broadcastPreview}>
            <div className={s.previewPageTitle}>
              <strong>Рассылки</strong>
              <span>
                <Plus size={11} />
                Создать
              </span>
            </div>
            <div className={s.previewTableHead}>
              <span>Название</span>
              <span>Статус</span>
            </div>
            {[
              {
                title: "Знакомство с продуктом",
                sub: "Сегодня, 12:00",
                status: "Отправлена",
                tone: "mint",
                width: "100%",
              },
              {
                title: "Новая коллекция",
                sub: "Сегодня, 15:30",
                status: "Отправляется",
                tone: "blue",
                width: "62%",
              },
              {
                title: "Напоминание о встрече",
                sub: "Завтра, 10:00",
                status: "Запланирована",
                tone: "purple",
                width: "0%",
              },
            ].map((row) => (
              <div className={s.previewCampaign} key={row.title}>
                <span className={`${s.campaignIcon} ${s[row.tone]}`}>
                  <Send size={15} />
                </span>
                <div>
                  <strong>{row.title}</strong>
                  <small>{row.sub}</small>
                  <span className={s.campaignTrack}>
                    <i style={{ width: row.width }} />
                  </span>
                </div>
                <span className={`${s.status} ${s[row.tone]}`}>
                  {row.status}
                </span>
              </div>
            ))}
          </div>
        )}
        {active === 2 && (
          <div className={s.telegramPreview}>
            <div className={s.telegramHead}>
              <span>
                <Bot size={22} />
              </span>
              <div>
                <strong>Ваш Telegram-бот</strong>
                <small>бот · демонстрация диалога</small>
              </div>
              <span>•••</span>
            </div>
            <div className={s.chatDate}>Сегодня</div>
            <div className={s.chatIncoming}>
              Привет! Рады видеть вас 👋
              <br />
              Что вам интересно?<small>12:00</small>
              <span>Посмотреть возможности →</span>
              <span>Узнать больше →</span>
            </div>
            <div className={s.chatOutgoing}>
              Посмотреть возможности<small>12:01 ✓✓</small>
            </div>
            <div className={s.chatIncoming}>
              Отлично! Давайте покажу,
              <br />
              как всё устроено.<small>12:01</small>
            </div>
            <div className={s.chatInput}>
              Сообщение
              <MessageCircle size={16} />
              <Send size={16} />
            </div>
          </div>
        )}
        {active === 3 && (
          <div className={s.codePreview}>
            <div className={s.codeFile}>
              <Code2 size={14} />
              Код · Персональное приветствие
              <span>
                Сохранено
                <Check size={11} />
              </span>
            </div>
            <pre>
              <code>
                <span className={s.codeComment}>
                  # Всё начинается с ваших правил
                </span>
                {"\n\n"}
                <span className={s.codePurple}>if</span>
                {" интерес == "}
                <span className={s.codeGreen}>"продукт"</span>
                {":\n"}
                {"  "}
                <span className={s.codeBlue}>метка</span>
                {" = "}
                <span className={s.codeGreen}>"интересуется"</span>
                {"\n\n"}
                {"имя = "}
                <span className={s.codeGreen}>{'"#{name}"'}</span>
                {"\n"}
                {"текст = "}
                <span className={s.codeGreen}>{'"Привет, #{name}! 👋"'}</span>
                {"\n\n"}
                <span className={s.codeComment}>
                  # Переменные, условия, ваши идеи
                </span>
                {"\n"}
                <span className={s.codeCaret}>▌</span>
              </code>
            </pre>
            <div className={s.codeFoot}>
              <span className={s.liveDot} />
              Логика вашего сценария
              <ShieldCheck size={13} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Platform() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const inViewRef = useRef(false);
  const item = surfaces[active];
  const Icon = item.icon;

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        inViewRef.current = entry.isIntersecting;
      },
      { threshold: 0.3 },
    );
    if (panelRef.current) observer.observe(panelRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const interval = window.setInterval(() => {
      if (!document.hidden && inViewRef.current)
        setActive((value) => (value + 1) % surfaces.length);
    }, 8000);
    return () => window.clearInterval(interval);
  }, [paused, active]);

  function choose(index: number) {
    setActive((index + surfaces.length) % surfaces.length);
  }

  return (
    <div
      ref={panelRef}
      className={`${s.platformPanel} ${s.glass} ${s.reveal}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          setPaused(false);
      }}
    >
      <div className={s.platformTop}>
        <div
          className={s.surfaceTabs}
          role="tablist"
          aria-label="Возможности платформы"
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
              return;
            event.preventDefault();
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? surfaces.length - 1
                  : (active +
                      (event.key === "ArrowRight" ? 1 : -1) +
                      surfaces.length) %
                    surfaces.length;
            choose(next);
            document.getElementById(`surface-tab-${next}`)?.focus();
          }}
        >
          {surfaces.map((surface, index) => (
            <button
              key={surface.name}
              id={`surface-tab-${index}`}
              role="tab"
              aria-selected={active === index}
              aria-controls="surface-panel"
              tabIndex={active === index ? 0 : -1}
              className={active === index ? s.surfaceActive : ""}
              onClick={() => choose(index)}
            >
              <surface.icon size={15} />
              {surface.name}
            </button>
          ))}
        </div>
        <div className={s.surfaceArrows}>
          <button
            aria-label="Предыдущая возможность"
            onClick={() => choose(active - 1)}
          >
            <ChevronLeft size={19} />
          </button>
          <button
            aria-label="Следующая возможность"
            onClick={() => choose(active + 1)}
          >
            <ChevronRight size={19} />
          </button>
        </div>
      </div>
      <div
        className={s.surfaceBody}
        id="surface-panel"
        role="tabpanel"
        aria-labelledby={`surface-tab-${active}`}
      >
        <ProductPreview active={active} />
        <div className={s.surfaceCopy} key={active}>
          <span className={s.surfaceEyebrow}>
            <span>
              <Icon size={18} />
            </span>
            {item.eyebrow}
          </span>
          <h3>{item.title}</h3>
          <p>{item.description}</p>
          <ul>
            {item.bullets.map((bullet) => (
              <li key={bullet}>
                <span>
                  <Check size={12} />
                </span>
                {bullet}
              </li>
            ))}
          </ul>
          <PrimaryLink href={item.href}>Открыть платформу</PrimaryLink>
        </div>
      </div>
      <div className={s.surfacePagination} aria-label="Выбор возможности">
        {surfaces.map((surface, index) => (
          <button
            key={surface.name}
            className={index === active ? s.dotActive : ""}
            aria-label={`Показать: ${surface.name}`}
            aria-pressed={index === active}
            onClick={() => choose(index)}
          />
        ))}
      </div>
    </div>
  );
}

function ScenarioPlanner() {
  const [messages, setMessages] = useState(5);
  return (
    <div className={`${s.planner} ${s.glass}`}>
      <span className={s.plannerEyebrow}>
        <Workflow size={16} />
        ВАШ СЛЕДУЮЩИЙ СЦЕНАРИЙ
      </span>
      <label htmlFor="flowbot-messages">
        Сообщений в цепочке<strong>{messages}</strong>
      </label>
      <input
        id="flowbot-messages"
        aria-label="Сообщений в цепочке"
        type="range"
        min="2"
        max="12"
        value={messages}
        onChange={(event) => setMessages(Number(event.target.value))}
        style={
          {
            "--range-progress": `${((messages - 2) / 10) * 100}%`,
          } as CSSProperties
        }
      />
      <div className={s.rangeLabels}>
        <span>Короткое знакомство</span>
        <span>Большая история</span>
      </div>
      <div className={s.plannerResult}>
        <span>Одна идея. Столько возможностей.</span>
        <strong>
          {messages}
          <span>
            {messages >= 2 && messages <= 4 ? " сообщения" : " сообщений"}
          </span>
        </strong>
        <p>
          Добавьте кнопки, паузы и условия.
          <br />
          Остальное сложится в ваш поток.
        </p>
      </div>
      <PrimaryLink>Собрать свой сценарий</PrimaryLink>
      <small>Иллюстрация структуры. Вы сами выбираете логику.</small>
    </div>
  );
}

export function Landing() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [openQuestion, setOpenQuestion] = useState<number | null>(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    root.dataset.motion = "on";
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) {
            (entry.target as HTMLElement).dataset.visible = "true";
            observer.unobserve(entry.target);
          }
      },
      { threshold: 0.08 },
    );
    root
      .querySelectorAll(`.${s.reveal}`)
      .forEach((element) => observer.observe(element));
    return () => {
      observer.disconnect();
      delete root.dataset.motion;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        document.getElementById("landing-menu-toggle")?.focus();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [menuOpen]);

  return (
    <div className={s.page} id="top" ref={rootRef}>
      <a className={s.skipLink} href="#landing-main">
        К содержимому
      </a>
      <svg className={s.filterDefs} aria-hidden="true">
        <defs>
          <filter
            id="flowbot-liquid-glass"
            x="-20%"
            y="-40%"
            width="140%"
            height="180%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.012 0.025"
              numOctaves="1"
              seed="8"
              result="noise"
            />
            <feGaussianBlur in="noise" stdDeviation="2" result="smoothNoise" />
            <feDisplacementMap
              in="SourceGraphic"
              in2="smoothNoise"
              scale="9"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
      <header className={s.header}>
        <span className={`${s.language} ${s.glass}`}>
          <Globe2 size={14} />
          RU
          <ChevronDown size={11} />
        </span>
        <nav
          className={s.nav}
          ref={navRef}
          aria-label="Главная навигация"
          onPointerMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            navRef.current?.style.setProperty(
              "--light-x",
              `${event.clientX - bounds.left}px`,
            );
          }}
        >
          <div className={s.navGlass} aria-hidden="true" />
          <div className={s.navShine} aria-hidden="true" />
          <Brand />
          <div className={s.desktopLinks}>
            {navigation.map((link) => (
              <a href={link.href} key={link.href}>
                {link.label}
              </a>
            ))}
          </div>
          <div className={s.navActions}>
            <a className={s.loginLink} href="/">
              Войти
            </a>
            <a className={s.navCta} href="/">
              Начать
              <ArrowUpRight size={15} />
            </a>
            <button
              id="landing-menu-toggle"
              className={s.menuToggle}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-menu"
              aria-label={menuOpen ? "Закрыть меню" : "Открыть меню"}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
          {menuOpen && (
            <div className={s.mobileMenu} id="landing-mobile-menu">
              {navigation.map((link) => (
                <a
                  href={link.href}
                  key={link.href}
                  onClick={() => setMenuOpen(false)}
                >
                  {link.label}
                  <ArrowUpRight size={16} />
                </a>
              ))}
              <a href="/">
                Войти в Flowbot
                <ArrowRight size={16} />
              </a>
            </div>
          )}
        </nav>
      </header>

      <main id="landing-main">
        <section
          className={`${s.hero} ${s.container}`}
          aria-labelledby="hero-title"
        >
          <div className={s.heroCopy}>
            <a href="#platform" className={s.announcement}>
              <span>FLOW</span>Меньше рутины. Больше ваших идей.
              <i>
                <ArrowUpRight size={12} />
              </i>
            </a>
            <h1 id="hero-title">
              Ваши воронки.
              <br />
              <span className={s.gradientText}>На автопилоте</span>
              <span className={s.heroPeriod}>.</span>
            </h1>
            <p className={s.heroDescription}>
              Соединяйте сообщения, действия и людей. Flowbot берёт на себя{" "}
              <a href="#possibilities">Telegram-воронки</a>, рассылки и
              автоматизацию — а вы занимаетесь тем, что действительно важно.
            </p>
            <div className={`${s.heroAction} ${s.glass}`}>
              <span>
                <Send size={18} />
                Всё начинается с одного сообщения
              </span>
              <PrimaryLink>Создать поток</PrimaryLink>
            </div>
            <div className={s.heroMiniCards}>
              <a
                className={`${s.heroMiniCard} ${s.glass}`}
                href="#possibilities"
              >
                <div>
                  <strong>Воронки</strong>
                  <span>Всё связано</span>
                  <ArrowUpRight size={17} />
                </div>
                <ul>
                  <li>
                    <span>Сообщение</span>
                    <span className={s.tinyNode}>
                      <MessageCircle size={11} />
                      Привет! 👋
                    </span>
                  </li>
                  <li>
                    <span>Условие</span>
                    <span className={s.tinyNode}>
                      <GitBranch size={11} />
                      Свой путь
                    </span>
                  </li>
                  <li>
                    <span>Действие</span>
                    <span className={s.miniGreen}>
                      <Check size={12} />
                      Готово
                    </span>
                  </li>
                </ul>
              </a>
              <a className={`${s.heroMiniCard} ${s.glass}`} href="#platform">
                <div>
                  <strong>Рассылки</strong>
                  <span>В нужный момент</span>
                  <ArrowUpRight size={17} />
                </div>
                <ul>
                  <li>
                    <span>Новый анонс</span>
                    <span className={s.miniGreen}>
                      Отправлен
                      <Check size={11} />
                    </span>
                  </li>
                  <li>
                    <span>Напоминание</span>
                    <span>Завтра, 10:00</span>
                  </li>
                  <li>
                    <span>Следующая идея</span>
                    <span className={s.miniBlue}>Уже в планах</span>
                  </li>
                </ul>
              </a>
            </div>
            <span className={s.heroFootnote}>
              <span className={s.liveDot} />
              Вы управляете логикой. Flowbot соединяет шаги.
            </span>
          </div>
          <AutomationBadge />
        </section>

        <div className={s.marqueeSection}>
          <span className={s.eyebrow}>СОБРАНО В ОДИН ПОТОК</span>
          <div className={s.marqueeMask}>
            <div className={s.marqueeTrack}>
              {[0, 1].map((copy) => (
                <div
                  className={s.marqueeGroup}
                  key={copy}
                  aria-hidden={copy === 1}
                >
                  {[
                    { icon: Send, title: "Telegram" },
                    { icon: Workflow, title: "Воронки" },
                    { icon: MessageCircle, title: "Сообщения" },
                    { icon: Radio, title: "Рассылки" },
                    { icon: Code2, title: "Ваша логика" },
                    { icon: Users, title: "Командная работа" },
                  ].map(({ icon: Icon, title }) => (
                    <span key={title}>
                      <Icon size={27} strokeWidth={1.6} />
                      {title}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        <section
          className={`${s.section} ${s.container}`}
          id="possibilities"
          aria-labelledby="possibilities-title"
        >
          <div className={`${s.sectionHeading} ${s.reveal}`}>
            <h2 id="possibilities-title">
              Всё, что нужно.
              <br className={s.mobileBreak} />{" "}
              <span className={s.gradientText}>В одном потоке.</span>
            </h2>
          </div>
          <div className={s.productCards}>
            <article className={`${s.productCard} ${s.glass} ${s.reveal}`}>
              <div className={s.productCardHead}>
                <div>
                  <h3>Визуальные воронки</h3>
                  <p>От первого «привет» до следующего шага</p>
                </div>
                <span className={`${s.status} ${s.blue}`}>
                  <span className={s.liveDot} />
                  ВАША ЛОГИКА
                </span>
              </div>
              <div className={s.productRows}>
                {[
                  {
                    icon: MessageCircle,
                    title: "Знакомство",
                    sub: "Первое сообщение и кнопки",
                    tone: "rose",
                    value: "Сообщение",
                  },
                  {
                    icon: GitBranch,
                    title: "Свой путь",
                    sub: "Разные ответы — разные сценарии",
                    tone: "purple",
                    value: "Условие",
                  },
                  {
                    icon: Zap,
                    title: "Следующий шаг",
                    sub: "Метки, переменные и действия",
                    tone: "mint",
                    value: "Действие",
                  },
                ].map(({ icon: Icon, title, sub, tone, value }, index) => (
                  <div className={s.productRow} key={title}>
                    <span className={`${s.rowIcon} ${s[tone]}`}>
                      <Icon size={17} />
                    </span>
                    <div>
                      <strong>{title}</strong>
                      <small>{sub}</small>
                    </div>
                    <Sparkline blue={index === 1} />
                    <span className={s.rowValue}>{value}</span>
                  </div>
                ))}
              </div>
              <div className={s.productCardFoot}>
                <a href="#how-it-works" className={s.secondaryButton}>
                  Как это работает
                  <ArrowUpRight size={13} />
                </a>
                <PrimaryLink href="#platform">Посмотреть</PrimaryLink>
              </div>
            </article>
            <article className={`${s.productCard} ${s.glass} ${s.reveal}`}>
              <div className={s.productCardHead}>
                <div>
                  <h3>Telegram-рассылки</h3>
                  <p>Важное сообщение. Подходящий момент.</p>
                </div>
                <span className={`${s.status} ${s.mint}`}>
                  <span className={s.liveDot} />
                  ВАШ РИТМ
                </span>
              </div>
              <div className={s.productRows}>
                {[
                  {
                    title: "Анонс запуска",
                    sub: "Текст, медиа и кнопки",
                    status: "Отправлена",
                    tone: "mint",
                    icon: Check,
                  },
                  {
                    title: "Полезный материал",
                    sub: "Продолжение вашей истории",
                    status: "В процессе",
                    tone: "blue",
                    icon: Radio,
                  },
                  {
                    title: "Не забудьте о встрече",
                    sub: "Когда это действительно нужно",
                    status: "По плану",
                    tone: "purple",
                    icon: Clock3,
                  },
                ].map(({ title, sub, status, tone, icon: Icon }, index) => (
                  <div className={s.productRow} key={title}>
                    <span className={`${s.rowIcon} ${s[tone]}`}>
                      <Icon size={17} />
                    </span>
                    <div>
                      <strong>{title}</strong>
                      <small>{sub}</small>
                    </div>
                    <div className={s.equalizer} aria-hidden="true">
                      {Array.from({ length: 17 }, (_, bar) => (
                        <i
                          key={bar}
                          style={
                            {
                              "--bar": `${(bar * 7 + index * 11) % 19}px`,
                              animationDelay: `${bar * -0.09}s`,
                            } as CSSProperties
                          }
                        />
                      ))}
                    </div>
                    <span className={`${s.status} ${s[tone]}`}>{status}</span>
                  </div>
                ))}
              </div>
              <div className={s.productCardFoot}>
                <span className={s.demoLabel}>Иллюстрация кампаний</span>
                <PrimaryLink href="/broadcasts">К рассылкам</PrimaryLink>
              </div>
            </article>
          </div>
        </section>

        <section
          className={`${s.section} ${s.container}`}
          id="how-it-works"
          aria-labelledby="how-title"
        >
          <div className={`${s.sectionHeading} ${s.reveal}`}>
            <span className={s.eyebrow}>МЕНЬШЕ РУТИНЫ, БОЛЬШЕ ПОТОКА</span>
            <h2 id="how-title">
              Вы задаёте логику.
              <br />
              <span className={s.gradientText}>Flowbot ведёт дальше.</span>
            </h2>
            <p>
              Все детали складываются в одну систему.
              <br />
              Простые шаги — для ваших больших идей.
            </p>
          </div>
          <div className={s.bento}>
            <article className={`${s.bentoFeatured} ${s.glass} ${s.reveal}`}>
              <div className={s.bentoFeaturedTop}>
                <IconTile icon={Workflow} tone="blue" />
                <span>01 / ВАШ ПЕРВЫЙ ПОТОК</span>
              </div>
              <div className={s.terminal}>
                <div>
                  <span>→</span> Идея: познакомиться с подписчиком
                </div>
                <div>
                  <b>✓</b> Сообщение добавлено
                </div>
                <div>
                  <b>✓</b> Кнопки на своём месте
                </div>
                <div>
                  <b>✓</b> Следующий шаг связан
                </div>
                <div className={s.terminalLast}>
                  <span>→</span> История начинается
                  <span className={s.codeCaret}>▌</span>
                </div>
              </div>
              <h3>
                Из идеи —<br />
                <span className={s.gradientText}>в работающий сценарий.</span>
              </h3>
              <p>
                Соединяйте блоки на канве. Каждый шаг понятен, каждый переход —
                перед глазами.
              </p>
            </article>
            <article className={`${s.numberCard} ${s.glass} ${s.reveal}`}>
              <strong>
                01<span>место</span>
              </strong>
              <p>
                Воронки, боты и рассылки.
                <br />
                Все ваши процессы рядом.
              </p>
              <Layers3 size={27} />
            </article>
            <article className={`${s.numberCard} ${s.glass} ${s.reveal}`}>
              <strong>
                50<span>действий</span>
              </strong>
              <p>
                Личная история изменений.
                <br />
                Можно вернуться на шаг назад.
              </p>
              <History size={27} />
            </article>
            <article className={`${s.controlCard} ${s.glass} ${s.reveal}`}>
              <IconTile icon={ShieldCheck} />
              <div>
                <h3>
                  Автоматизация под вашим контролем
                  <span className={`${s.status} ${s.mint}`}>
                    <span className={s.liveDot} />
                    FLOW
                  </span>
                </h3>
                <p>
                  Вы выбираете момент запуска, проверяете сценарий и управляете
                  отправками. Весь путь остаётся видимым.
                </p>
              </div>
              <div className={s.controlBars} aria-hidden="true">
                {[15, 23, 13, 31, 25, 40, 34, 47, 39, 54, 45, 60].map(
                  (height, index) => (
                    <i
                      key={index}
                      style={{ height, animationDelay: `${index * -0.17}s` }}
                    />
                  ),
                )}
              </div>
            </article>
            <article className={`${s.bentoBottom} ${s.glass} ${s.reveal}`}>
              <IconTile icon={Users} tone="purple" />
              <h3>Одна команда. Общий проект.</h3>
              <p>
                Приглашайте участников, назначайте права и собирайте сценарии
                вместе. У каждого — свои задачи и своя история изменений.
              </p>
              <div className={s.teamAvatars} aria-hidden="true">
                <span>ВЫ</span>
                <span>Д</span>
                <span>А</span>
                <i>
                  <Plus size={14} />
                </i>
                <small>Идеи лучше, когда они общие</small>
              </div>
            </article>
            <article className={`${s.bentoBottom} ${s.glass} ${s.reveal}`}>
              <IconTile icon={Sparkles} tone="rose" />
              <h3>Сообщения с характером.</h3>
              <p>
                Добавляйте изображения, видео, аудио и кнопки. Форматируйте
                текст и обращайтесь к человеку по имени.
              </p>
              <div className={s.contentTools} aria-hidden="true">
                <span>
                  <MessageCircle size={17} />
                </span>
                <span>
                  <FileImage size={17} />
                </span>
                <span>
                  <Play size={17} />
                </span>
                <span>
                  <AudioLines size={17} />
                </span>
                <span>
                  <Code2 size={17} />
                </span>
                <i>Ваша история, ваш формат</i>
              </div>
            </article>
          </div>
        </section>

        <section
          className={`${s.section} ${s.container}`}
          id="platform"
          aria-labelledby="platform-title"
        >
          <div className={`${s.sectionHeading} ${s.reveal}`}>
            <span className={s.eyebrow}>ОДНА ПЛАТФОРМА</span>
            <h2 id="platform-title">
              Идея. Сообщение. <span className={s.gradientText}>Поток.</span>
            </h2>
            <p>
              Собирайте, отправляйте, управляйте.
              <br />В привычном браузере, в вашем ритме.
            </p>
          </div>
          <Platform />
        </section>

        <section
          className={`${s.faqSection} ${s.container}`}
          id="faq"
          aria-labelledby="faq-title"
        >
          <div className={`${s.sectionHeading} ${s.reveal}`}>
            <h2 id="faq-title">Хорошие вопросы.</h2>
          </div>
          <div className={`${s.faqList} ${s.reveal}`}>
            {questions.map((question, index) => (
              <article
                className={`${s.faqItem} ${openQuestion === index ? s.faqOpen : ""}`}
                key={question.title}
              >
                <h3>
                  <button
                    aria-expanded={openQuestion === index}
                    aria-controls={`faq-answer-${index}`}
                    onClick={() =>
                      setOpenQuestion(openQuestion === index ? null : index)
                    }
                  >
                    {question.title}
                    <ChevronDown size={17} />
                  </button>
                </h3>
                <div
                  className={s.faqAnswer}
                  id={`faq-answer-${index}`}
                  inert={openQuestion !== index}
                >
                  <div>
                    <p>{question.answer}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section
          className={`${s.ctaSection} ${s.container}`}
          aria-labelledby="cta-title"
        >
          <div className={`${s.ctaPanel} ${s.glass} ${s.reveal}`}>
            <div className={s.ctaCopy}>
              <span className={s.ctaPill}>
                <span className={s.liveDot} />
                ОТ ОДНОЙ ИДЕИ — К ЦЕЛОМУ ПОТОКУ
              </span>
              <h2 id="cta-title">
                Меньше вручную.
                <br />
                <span className={s.gradientText}>Больше по-вашему.</span>
              </h2>
              <p>
                Пусть сообщения находят свой момент,
                <br />а ваши идеи — своё продолжение.
              </p>
              <div className={s.ctaActions}>
                <PrimaryLink>Начать с первого шага</PrimaryLink>
                <a href="#platform">
                  Ещё раз посмотреть
                  <ArrowUpRight size={15} />
                </a>
              </div>
              <ul className={s.ctaChecks}>
                <li>
                  <Check size={13} />
                  Визуально
                </li>
                <li>
                  <Check size={13} />В вашем ритме
                </li>
                <li>
                  <Check size={13} />
                  Под контролем
                </li>
              </ul>
            </div>
            <ScenarioPlanner />
          </div>
        </section>

        <section
          className={`${s.startSection} ${s.container}`}
          id="start"
          aria-labelledby="start-title"
        >
          <div className={s.reveal}>
            <span className={s.eyebrow}>СЛЕДУЮЩИЙ ШАГ</span>
            <h2 id="start-title">
              У каждого потока
              <br />
              <span className={s.gradientText}>есть начало.</span>
            </h2>
            <p>
              Ваш следующий сценарий пока просто идея.
              <br />
              Давайте дадим ей форму.
            </p>
            <a href="#top" className={s.backToTop}>
              Вернуться к началу
              <ArrowDown size={14} />
            </a>
          </div>
          <div className={`${s.startSteps} ${s.glass} ${s.reveal}`}>
            <h3>От замысла — к диалогу</h3>
            <p>Три простых шага, чтобы начать.</p>
            {[
              {
                icon: Bot,
                title: "Подключите своего бота",
                sub: "Ваш Telegram, ваше имя и ваш стиль.",
              },
              {
                icon: Workflow,
                title: "Соберите сценарий",
                sub: "Сообщения, кнопки и немного вашей логики.",
              },
              {
                icon: Send,
                title: "Дайте истории начаться",
                sub: "Проверьте шаги и запустите свой поток.",
              },
            ].map(({ icon: Icon, title, sub }, index) => (
              <div key={title} className={s.startStep}>
                <span>
                  <Icon size={19} />
                </span>
                <div>
                  <strong>{title}</strong>
                  <small>{sub}</small>
                </div>
                <i>0{index + 1}</i>
              </div>
            ))}
            <PrimaryLink>Открыть Flowbot</PrimaryLink>
          </div>
        </section>
      </main>

      <footer className={`${s.footer} ${s.container}`}>
        <div className={s.footerMain}>
          <div className={s.footerBrand}>
            <Brand />
            <p>
              Соединяем сообщения,
              <br />
              действия и людей.
            </p>
            <span className={s.footerSocials}>
              <Send size={17} />
              <Workflow size={17} />
              <Command size={17} />
            </span>
          </div>
          <div>
            <h3>ПЛАТФОРМА</h3>
            <a href="#possibilities">Возможности</a>
            <a href="#how-it-works">Как это работает</a>
            <a href="#platform">Обзор платформы</a>
          </div>
          <div>
            <h3>ВАШ ПОТОК</h3>
            <a href="/">Конструктор</a>
            <a href="/broadcasts">Рассылки</a>
            <a href="/bots">Telegram-боты</a>
          </div>
          <div>
            <h3>ДАВАЙТЕ НАЧНЁМ</h3>
            <a href="/">Войти в аккаунт</a>
            <a href="#faq">Частые вопросы</a>
            <a href="#top">
              К первому шагу
              <ArrowUpRight size={12} />
            </a>
          </div>
        </div>
        <div className={s.footerBottom}>
          <span>
            <span className={s.liveDot} />
            Всё начинается с идеи
          </span>
          <span>© {new Date().getFullYear()} flowbot</span>
          <span>
            Made to flow
            <ArrowUpRight size={12} />
          </span>
        </div>
      </footer>
    </div>
  );
}
