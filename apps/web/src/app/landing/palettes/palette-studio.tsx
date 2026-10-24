"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  GitBranch,
  MessageCircle,
  Palette,
  Send,
  Sparkles,
  Workflow,
  Zap,
} from "lucide-react";
import { useState, type CSSProperties } from "react";
import s from "./palettes.module.css";

const palettes = [
  {
    id: "rose-plum",
    name: "Роза × Слива",
    tag: "Мой первый выбор",
    a: "#C22574",
    b: "#713BD1",
    background: "#FCF8FC",
    ink: "#231A2B",
    muted: "#66596D",
    mood: "Выразительный, современный, узнаваемый.",
    why: "Продолжает розовую точку в логотипе и даёт Flowbot свой характер. Фиолетовый добавляет глубину, розовый оставляет живость. Из пяти вариантов я бы начал с него.",
    use: "Розовый — основные действия и ссылки. Сливовый — второй полюс градиента и детали схемы. Подложки почти белые, текст тёмный.",
    caution:
      "Розовый лучше оставлять акцентом: большое количество яркой заливки сделает страницу слишком громкой.",
  },
  {
    id: "orange-berry",
    name: "Терракота × Ягода",
    tag: "Тёплый и живой",
    a: "#B84D19",
    b: "#BD286A",
    background: "#FFFAF5",
    ink: "#2D211C",
    muted: "#716057",
    mood: "Дружелюбный, энергичный, чуть менее привычный для SaaS.",
    why: "Тёплый фон и оранжево-ягодные акценты заметно отстраивают страницу от холодного GPUniq. Подходит, если хочется говорить с авторами, школами и небольшими командами живым языком.",
    use: "Терракота — кнопки и активные состояния. Ягодный — градиентные заголовки и отдельные акценты. Основа — тёплый белый.",
    caution:
      "Не смешивать с большим количеством чистого красного: сообщения об ошибках должны оставаться различимыми.",
  },
  {
    id: "forest-olive",
    name: "Лес × Олива",
    tag: "Спокойный и собранный",
    a: "#24694E",
    b: "#566A2E",
    background: "#F7FAF4",
    ink: "#1C2920",
    muted: "#5A685C",
    mood: "Спокойный, основательный, сдержанный.",
    why: "Меньше визуального шума, больше ощущения порядка. Хороший вариант для продукта, который помогает убрать рутину. Это зелёная гамма без бирюзы и синего.",
    use: "Лесной — действия и ссылки. Оливковый — второй цвет и подсветка. Светлый фон сохраняет воздушность и стекло.",
    caution:
      "Розовая точка логотипа здесь остаётся отдельной небольшой деталью бренда; не стоит превращать её в третий крупный акцент.",
  },
  {
    id: "plum-copper",
    name: "Слива × Медь",
    tag: "Смелый и контрастный",
    a: "#713BD1",
    b: "#9A5D2C",
    background: "#FBF8FC",
    ink: "#261E2E",
    muted: "#6C5E70",
    mood: "Глубокий, необычный, более редакционный.",
    why: "Фиолетовый и приглушённая медь дают сильное различие температур. Подойдёт, если хочется более авторского визуального языка и яркого первого экрана.",
    use: "Сливовый — основной цвет действий. Медный — второй конец градиента и редкие детали. Поверхности остаются очень светлыми.",
    caution:
      "Цвета лучше дозировать: активные заливки двух оттенков рядом могут спорить за внимание.",
  },
  {
    id: "graphite-rose",
    name: "Графит × Роза",
    tag: "Мой второй выбор",
    a: "#384454",
    b: "#AD2E68",
    background: "#FAF9FA",
    ink: "#21222A",
    muted: "#66636D",
    mood: "Лаконичный, уверенный, ближе к интерфейсу платформы.",
    why: "Самая естественная связь с чёрно-белой основой текущего Flowbot. Графит держит структуру, розовый выделяет нужные действия. Выбрал бы его для более строгого B2B-образа.",
    use: "Графит — спокойные кнопки и шапка. Розовый — главный CTA и активные состояния. Градиент можно оставить только в первом экране.",
    caution:
      "Он менее эффектный, чем первый вариант, зато легче выдерживать единый стиль по мере роста продукта.",
  },
] as const;

function luminance(hex: string) {
  const c = [1, 3, 5].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
}

function contrast(foreground: string, background: string) {
  const values = [luminance(foreground), luminance(background)].sort(
    (a, b) => b - a,
  );
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function Wordmark() {
  return (
    <span className={`flowbot-symbol ${s.wordmark}`} aria-label="flowbot">
      flowbot
      <span className="brand-point" />
    </span>
  );
}

export function PaletteStudio() {
  const [selected, setSelected] = useState(0);
  const [copyState, setCopyState] = useState(false);
  const [demoNotice, setDemoNotice] = useState(false);
  const palette = palettes[selected];
  const variables = {
    "--accent-a": palette.a,
    "--accent-b": palette.b,
    "--palette-bg": palette.background,
    "--palette-ink": palette.ink,
    "--palette-muted": palette.muted,
  } as CSSProperties;
  const roles = [
    ["Основной акцент", palette.a],
    ["Второй акцент", palette.b],
    ["Фон", palette.background],
    ["Основной текст", palette.ink],
    ["Вторичный текст", palette.muted],
  ];

  async function copyPalette() {
    const value = `${palette.name}\n${roles.map(([name, color]) => `${name}: ${color}`).join("\n")}`;
    try {
      await navigator.clipboard.writeText(value);
      setCopyState(true);
      window.setTimeout(() => setCopyState(false), 1800);
    } catch {
      setCopyState(false);
    }
  }

  return (
    <main className={s.page} style={variables}>
      <header className={s.studioHeader}>
        <Wordmark />
        <a href="/landing">
          <ArrowLeft size={15} />К лендингу
        </a>
      </header>
      <section className={s.introduction} aria-labelledby="palette-title">
        <span className={s.eyebrow}>
          <Palette size={15} />
          ЦВЕТ FLOWBOT
        </span>
        <h1 id="palette-title">Найдём ваш оттенок.</h1>
        <p>
          Пять направлений на одном макете. Переключайте цвета, смотрите на
          кнопки в движении и выбирайте настроение бренда.
        </p>
        <span className={s.draftNote}>
          Это варианты для выбора. Новая палитра ещё не применена к основному
          лендингу.
        </span>
      </section>

      <div
        className={s.palettePicker}
        role="group"
        aria-label="Выбор цветовой палитры"
      >
        {palettes.map((item, index) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={index === selected}
            className={`${s.paletteChoice} ${index === selected ? s.selected : ""}`}
            onClick={() => {
              setSelected(index);
              setDemoNotice(false);
              setCopyState(false);
            }}
          >
            <span className={s.choiceTop}>
              <span>0{index + 1}</span>
              {index === selected ? (
                <Check size={15} />
              ) : (
                <ArrowUpRight size={14} />
              )}
            </span>
            <strong>{item.name}</strong>
            <span className={s.choiceTag}>{item.tag}</span>
            <span className={s.choiceSwatches} aria-hidden="true">
              {[item.a, item.b, item.background, item.ink].map((color) => (
                <i key={color} style={{ backgroundColor: color }} />
              ))}
            </span>
          </button>
        ))}
      </div>

      <section
        className={s.preview}
        aria-label={`Макет в палитре «${palette.name}»`}
      >
        <div className={s.previewGrid} />
        <nav className={s.previewNav} aria-label="Пример меню">
          <Wordmark />
          <div className={s.previewLinks}>
            <span>Возможности</span>
            <span>Как это работает</span>
            <span>Платформа</span>
          </div>
          <button
            type="button"
            className={s.solidButton}
            onClick={() => setDemoNotice(!demoNotice)}
          >
            Начать
          </button>
        </nav>
        <div className={s.previewHero}>
          <div className={s.previewCopy}>
            <span className={s.announcement}>
              <span>FLOW</span>Меньше рутины. Больше ваших идей.
              <ArrowUpRight size={13} />
            </span>
            <h2>
              Ваши воронки.
              <br />
              <span className={s.gradientText}>На автопилоте.</span>
            </h2>
            <p>
              Соединяйте сообщения, действия и людей. Flowbot берёт на себя
              воронки и рассылки — а вы занимаетесь тем, что действительно
              важно.
            </p>
            <div className={s.heroAction}>
              <span>
                <Send size={18} />
                Всё начинается с сообщения
              </span>
              <button
                className={s.gradientButton}
                type="button"
                onClick={() => setDemoNotice(!demoNotice)}
              >
                Создать поток
                <ArrowRight size={17} />
              </button>
            </div>
            <div className={s.exampleCards}>
              <article>
                <h3>
                  Воронки<span>Всё связано</span>
                </h3>
                <div>
                  <span>Сообщение</span>
                  <span>
                    <MessageCircle size={13} />
                    Привет! 👋
                  </span>
                </div>
                <div>
                  <span>Условие</span>
                  <span>
                    <GitBranch size={13} />
                    Свой путь
                  </span>
                </div>
                <div>
                  <span>Действие</span>
                  <span className={s.accentText}>
                    <Check size={13} />
                    Готово
                  </span>
                </div>
              </article>
              <article>
                <h3>
                  Рассылки<span>В нужный момент</span>
                </h3>
                <div>
                  <span>Анонс запуска</span>
                  <span className={s.accentText}>
                    Отправлен
                    <Check size={13} />
                  </span>
                </div>
                <div>
                  <span>Напоминание</span>
                  <span>Завтра, 10:00</span>
                </div>
                <div>
                  <span>Следующая идея</span>
                  <span className={s.secondAccent}>Уже в планах</span>
                </div>
              </article>
            </div>
            <div className={s.previewNotice} aria-live="polite">
              {demoNotice
                ? `Сейчас вы смотрите «${palette.name}». Цвета основного сайта не изменены.`
                : "Живой макет · одинаковая композиция во всех вариантах"}
            </div>
          </div>
          <div className={s.flowArt} aria-label="Демонстрационный сценарий">
            <div className={s.flowTop}>
              <span>
                <Workflow size={16} />
                ВАШ СЦЕНАРИЙ
              </span>
              <span className={s.flowLive}>
                <i />В ПОТОКЕ
              </span>
            </div>
            <div className={s.flowCanvas} aria-hidden="true">
              <svg viewBox="0 0 320 390" fill="none">
                <path
                  d="M108 96C108 143 205 117 205 166M205 241C205 286 112 257 112 299"
                  className={s.flowLine}
                />
                <path
                  d="M108 96C108 143 205 117 205 166M205 241C205 286 112 257 112 299"
                  className={s.flowPulse}
                />
              </svg>
              <div className={`${s.flowNode} ${s.flowStart}`}>
                <span>
                  <Zap size={13} />
                  Старт
                </span>
                <strong>/start</strong>
                <i />
              </div>
              <div className={`${s.flowNode} ${s.flowMessage}`}>
                <span>
                  <MessageCircle size={13} />
                  Знакомство
                </span>
                <strong>{"Привет, #{name}! 👋"}</strong>
                <small>Давайте начнём</small>
                <i />
              </div>
              <div className={`${s.flowNode} ${s.flowDelay}`}>
                <span>
                  <Clock3 size={13} />
                  Следующий шаг
                </span>
                <strong>В вашем ритме</strong>
              </div>
            </div>
            <div className={s.flowBottom}>
              <Sparkles size={15} />
              Вы придумываете. Flowbot соединяет.
            </div>
          </div>
        </div>
      </section>

      <section className={s.details} aria-labelledby="details-title">
        <div className={s.recommendation}>
          <span className={s.eyebrow}>
            0{selected + 1} / {palette.tag}
          </span>
          <h2 id="details-title">{palette.name}</h2>
          <strong>{palette.mood}</strong>
          <p>{palette.why}</p>
          <div className={s.usage}>
            <h3>Как использовать</h3>
            <p>{palette.use}</p>
          </div>
          <p className={s.tradeoff}>{palette.caution}</p>
        </div>
        <div className={s.tokens}>
          <div className={s.tokensHead}>
            <h3>Цвета и роли</h3>
            <button type="button" onClick={copyPalette}>
              <Copy size={14} />
              {copyState ? "Скопировано" : "Копировать"}
            </button>
          </div>
          {roles.map(([name, color]) => (
            <div className={s.token} key={name}>
              <span style={{ background: color }} />
              <strong>{name}</strong>
              <code>{color}</code>
            </div>
          ))}
          <div className={s.contrastNote}>
            <Check size={15} />
            <span>
              Белый текст на акцентах:{" "}
              <b>{contrast("#FFFFFF", palette.a).toFixed(1)}:1</b> и{" "}
              <b>{contrast("#FFFFFF", palette.b).toFixed(1)}:1</b>.
              <small>
                Расчёт для сплошных цветов. Ориентир для обычного текста — от
                4.5:1.
              </small>
            </span>
          </div>
        </div>
      </section>
      <footer className={s.footer}>
        <p>
          Подход к ролям цвета:{" "}
          <a
            href="https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale"
            target="_blank"
            rel="noreferrer"
          >
            Radix Colors
          </a>
          . Ориентир читаемости:{" "}
          <a
            href="https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html"
            target="_blank"
            rel="noreferrer"
          >
            WCAG Contrast
          </a>
          . Сочетания и рекомендации — предложения для Flowbot.
        </p>
        <a href="/landing">
          Вернуться к лендингу
          <ArrowRight size={14} />
        </a>
      </footer>
    </main>
  );
}
