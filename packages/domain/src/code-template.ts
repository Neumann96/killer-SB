import {
  CodeError,
  codeString,
  evaluateCodeExpression,
  type CodeOptions,
  type CodeVariables,
  type CodeValue,
} from "./code";
import { createCodeFunctions } from "./code-functions";
export function readCodeMarker(
  source: string,
  start: number,
): { body: string; end: number } {
  let depth = 1,
    quote = "",
    escaped = false;
  for (let i = start + 2; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "{") depth++;
    if (c === "}" && --depth === 0)
      return { body: source.slice(start + 2, i), end: i + 1 };
  }
  throw new CodeError("Не закрыта подстановка #{...}");
}
const readMarker = readCodeMarker;
// Nested names are resolved as identifiers; expression arguments remain data.
export function renderCodeTemplate(
  source: string,
  variables: CodeVariables,
  options: CodeOptions = {},
  escape: (value: string) => string = (v) => v,
): string {
  const functions = options.functions ?? createCodeFunctions(),
    started = performance.now();
  let count = 0;
  const lookup = (raw: string): CodeValue => {
    let key = raw
      .replace(/^(?:client|клиент)\./, "")
      .replace(/^проект\./, "project.");
    if (key === "first_name" && Object.hasOwn(variables, "name")) key = "name";
    if (key === "name" && !Object.hasOwn(variables, "name")) key = "first_name";
    return Object.hasOwn(variables, key)
      ? variables[key]
      : Object.hasOwn(variables, `project.${key}`)
        ? variables[`project.${key}`]
        : null;
  };
  const resolve = (expression: string, depth = 0): CodeValue => {
    if (++count > 100 || depth > 24 || performance.now() - started > 1000)
      throw new CodeError("Слишком сложная подстановка");
    const text = expression.trim();
    if (
      /^(?:(?:project|проект|client|клиент)\.)?[\p{L}_][\p{L}\p{N}_]*$/u.test(
        text,
      )
    )
      return lookup(text);
    let name = "",
      dynamic = false,
      possibleName = true;
    for (let i = 0; i < text.length;) {
      if (text.startsWith("#{", i)) {
        const marker = readMarker(text, i);
        name += codeString(resolve(marker.body, depth + 1));
        i = marker.end;
        dynamic = true;
      } else if (/[\p{L}\p{N}_.]/u.test(text[i])) name += text[i++];
      else {
        possibleName = false;
        break;
      }
    }
    if (possibleName && dynamic) {
      if (
        !/^(?:(?:project|проект|client|клиент)\.)?[\p{L}_][\p{L}\p{N}_]*$/u.test(
          name,
        ) ||
        name.length > 108
      )
        throw new CodeError("Недопустимое имя вложенной переменной");
      return lookup(name);
    }
    const bindings: CodeVariables = { ...variables };
    let compiled = "",
      quote = "",
      escaped = false,
      index = 0;
    for (let i = 0; i < text.length;) {
      const c = text[i];
      if (text.startsWith("#{", i) && !escaped) {
        const marker = readMarker(text, i),
          value = resolve(marker.body, depth + 1);
        let key = `__flowbot_template_${index++}`;
        while (Object.hasOwn(bindings, key)) key += "_";
        bindings[key] = value;
        compiled += quote ? `#{${key}}` : key;
        i = marker.end;
        continue;
      }
      compiled += c;
      i++;
      if (quote) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === quote) quote = "";
      } else if (c === "'" || c === '"') quote = c;
    }
    return evaluateCodeExpression(compiled, bindings, {
      ...options,
      functions,
    });
  };
  let result = "",
    cursor = 0;
  const pattern = /#\{|\{(first_name|username)\}/g;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    result += source.slice(cursor, match.index);
    if (match[1]) {
      result += escape(codeString(lookup(match[1])));
      cursor = pattern.lastIndex;
    } else {
      const marker = readMarker(source, match.index);
      result += escape(codeString(resolve(marker.body)));
      cursor = marker.end;
      pattern.lastIndex = cursor;
    }
  }
  return result + source.slice(cursor);
}
