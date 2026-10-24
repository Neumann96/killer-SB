"use client";

import { Check, ChevronDown, Globe2 } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  landingLanguageKey,
  resolveLandingLocale,
  translateLanding,
  type LandingLocale,
} from "./landing-copy";
import s from "./landing.module.css";

const LanguageContext = createContext({
  locale: "ru" as LandingLocale,
  selectLocale: (_locale: LandingLocale) => {},
  t: (source: string) => source,
});

export function useLandingTranslation() {
  return useContext(LanguageContext).t;
}

export function useLandingLocale() {
  return useContext(LanguageContext).locale;
}

export function LandingLanguageProvider({
  children,
  initialLocale = "ru",
}: {
  children: ReactNode;
  initialLocale?: LandingLocale;
}) {
  const [locale, setLocale] = useState(initialLocale);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(landingLanguageKey);
    } catch {}
    setLocale(
      resolveLandingLocale(window.location.search, stored ?? initialLocale),
    );
  }, [initialLocale]);

  useEffect(() => {
    const previousLang = document.documentElement.lang;
    const previousTitle = document.title;
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    const previousDescription = description?.content;
    return () => {
      document.documentElement.lang = previousLang;
      document.title = previousTitle;
      if (description && previousDescription !== undefined)
        description.content = previousDescription;
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translateLanding(
      locale,
      "flowbot — ваши воронки на автопилоте",
    );
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    if (description)
      description.content = translateLanding(
        locale,
        "Визуальный конструктор Telegram-воронок и рассылок. Собирайте сценарии, создавайте сообщения и управляйте автоматизацией в одном месте.",
      );
  }, [locale]);

  function selectLocale(next: LandingLocale) {
    setLocale(next);
    try {
      window.localStorage.setItem(landingLanguageKey, next);
    } catch {}
    const url = new URL(window.location.href);
    url.searchParams.set("lang", next);
    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <LanguageContext.Provider
      value={{
        locale,
        selectLocale,
        t: (source) => translateLanding(locale, source),
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

const languages = [
  { locale: "en", country: "GB", name: "English" },
  { locale: "ru", country: "RU", name: "Русский" },
] as const;

export function LanguagePicker({ mobile = false }: { mobile?: boolean }) {
  const { locale, selectLocale, t } = useContext(LanguageContext);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    itemsRef.current[
      languages.findIndex((item) => item.locale === locale)
    ]?.focus();
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      )
        setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, locale]);

  return (
    <div
      ref={rootRef}
      className={`${s.languagePicker} ${mobile ? s.mobileLanguagePicker : ""}`}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`${s.language} ${s.glass}`}
        aria-label={`${t("Язык")}: ${locale.toUpperCase()}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Globe2 size={14} aria-hidden="true" />
        {locale.toUpperCase()}
        <ChevronDown
          size={11}
          className={s.languageChevron}
          data-open={open}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          className={s.languageDropdown}
          role="menu"
          id={menuId}
          aria-label={t("Выбрать язык")}
          onKeyDown={(event) => {
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
              return;
            event.preventDefault();
            const current = itemsRef.current.findIndex(
              (item) => item === document.activeElement,
            );
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? languages.length - 1
                  : (current +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      languages.length) %
                    languages.length;
            itemsRef.current[next]?.focus();
          }}
        >
          {languages.map((item, index) => (
            <button
              ref={(element) => {
                itemsRef.current[index] = element;
              }}
              key={item.locale}
              type="button"
              role="menuitemradio"
              aria-checked={item.locale === locale}
              lang={item.locale}
              tabIndex={-1}
              className={s.languageOption}
              onClick={() => {
                selectLocale(item.locale);
                setOpen(false);
                buttonRef.current?.focus();
              }}
            >
              <span className={s.languageCountry} aria-hidden="true">
                {item.country}
              </span>
              <span>{item.name}</span>
              <small aria-hidden="true">{item.locale.toUpperCase()}</small>
              <span className={s.languageCheck} aria-hidden="true">
                {item.locale === locale && (
                  <Check size={15} strokeWidth={2.5} />
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
