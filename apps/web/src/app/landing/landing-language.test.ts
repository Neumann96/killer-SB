import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { Landing } from "./landing";
import {
  englishCopy,
  resolveLandingLocale,
  translateLanding,
} from "./landing-copy";

describe("landing languages", () => {
  it("renders the English landing, demo, FAQ and navigation without untranslated Russian copy", () => {
    const html = renderToStaticMarkup(
      createElement(Landing, { initialLocale: "en" }),
    );
    expect(html).toContain('lang="en"');
    for (const text of [
      "Your funnels.",
      "On autopilot",
      "Get started",
      "What is Flowbot?",
      "My first flow",
      "Skip to content",
    ])
      expect(html).toContain(text);
    expect(html.match(/[^<>]*[\u0400-\u04ff][^<>]*/gu)).toEqual(null);
    expect(html).not.toContain("Deutsch");
  });

  it("keeps Russian as the default and retains existing page links", () => {
    const html = renderToStaticMarkup(createElement(Landing));
    expect(html).toContain('lang="ru"');
    for (const text of [
      "Ваши воронки.",
      "На автопилоте",
      "Начать",
      "Что такое Flowbot?",
      'href="/bots"',
      'href="/broadcasts"',
    ])
      expect(html).toContain(text);
  });

  it("has an English translation for every Russian string in the landing, including inactive previews", () => {
    const path = new URL("./landing.tsx", import.meta.url);
    const source = ts.createSourceFile(
      "landing.tsx",
      readFileSync(path, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const missing: string[] = [];
    function walk(node: ts.Node) {
      if (
        ts.isStringLiteral(node) &&
        /[\u0400-\u04ff]/u.test(node.text) &&
        !englishCopy[node.text.trim()]
      )
        missing.push(node.text);
      if (ts.isJsxText(node) && /[\u0400-\u04ff]/u.test(node.text))
        missing.push(node.text);
      if (ts.isTemplateHead(node) && /[\u0400-\u04ff]/u.test(node.text))
        missing.push(node.text);
      ts.forEachChild(node, walk);
    }
    walk(source);
    expect(missing).toEqual([]);
    expect(
      Object.values(englishCopy).every(
        (value) => value.trim() && !/[\u0400-\u04ff]/u.test(value),
      ),
    ).toBe(true);
  });

  it("uses an explicit supported URL language before a saved preference and defaults safely to Russian", () => {
    expect(resolveLandingLocale("?lang=en", "ru")).toBe("en");
    expect(resolveLandingLocale("?lang=ru", "en")).toBe("ru");
    expect(resolveLandingLocale("", "en")).toBe("en");
    expect(resolveLandingLocale("?lang=de", "en")).toBe("en");
    expect(resolveLandingLocale("?lang=de", "de")).toBe("ru");
    expect(resolveLandingLocale("", null)).toBe("ru");
  });

  it("preserves spaces and line breaks in translated inline text and code examples", () => {
    expect(translateLanding("en", " интерес == ")).toBe(" interest == ");
    expect(translateLanding("en", '"Привет, #{name}! 👋"')).toBe(
      '"Hi, #{name}! 👋"',
    );
    expect(translateLanding("en", "Сначала идея.\nПотом — просто блоки.")).toBe(
      "Start with an idea.\nBuild it with blocks.",
    );
    expect(translateLanding("ru", " сообщения")).toBe(" сообщения");
    expect(translateLanding("en", "Telegram")).toBe("Telegram");
  });
});
