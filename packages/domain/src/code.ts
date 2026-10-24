// Flowbot Code is a bounded data language. It never evaluates JavaScript.
export type CodeValue =
  null | boolean | number | string | CodeValue[] | { [key: string]: CodeValue };
export type CodeVariables = Record<string, CodeValue>;
export type CodeFunction = (...args: CodeValue[]) => CodeValue;
export class CodeError extends Error {
  constructor(
    message: string,
    readonly line = 1,
  ) {
    super(`Код, строка ${line}: ${message}`);
  }
}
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
    if (c === "{" && ++depth > 24)
      throw new CodeError("Слишком глубокая подстановка");
    if (c === "}" && --depth === 0)
      return { body: source.slice(start + 2, i), end: i + 1 };
  }
  throw new CodeError("Не закрыта подстановка #{...}");
}
type Token = {
  value: string;
  kind: "word" | "number" | "string" | "reference" | "symbol";
  line: number;
};
type Expr = {
  type: string;
  value?: string | number;
  parts: Expr[];
  line: number;
};
type Stmt = {
  type: string;
  line: number;
  expr?: Expr;
  target?: Expr;
  op?: string;
  body?: Stmt[];
  other?: Stmt[];
  init?: Stmt;
  after?: Stmt;
  local?: boolean;
};
function variableName(name: string, line: number): string {
  const normalized = name
    .replace(/^(?:client|клиент)\./, "")
    .replace(/^проект\./, "project.");
  const key = normalized.replace(/^project\./, "");
  try {
    safeCodeVariableName(key);
  } catch {
    throw new CodeError("Недопустимое имя переменной в #{...}", line);
  }
  return normalized;
}
// A marker produces a typed variable reference, never executable source text.
function reference(body: string, line: number, depth = 0): Expr {
  if (depth > 24) throw new CodeError("Слишком глубокая подстановка", line);
  const parts: Expr[] = [];
  let text = "",
    shape = "";
  for (let i = 0; i < body.length;) {
    if (body.startsWith("#{", i)) {
      if (text) parts.push({ type: "literal", value: text, parts: [], line });
      text = "";
      const marker = readCodeMarker(body, i);
      parts.push(reference(marker.body, line, depth + 1));
      shape += "x";
      i = marker.end;
    } else {
      text += body[i];
      shape += body[i++];
    }
  }
  variableName(shape, line);
  if (text) parts.push({ type: "literal", value: text, parts: [], line });
  return { type: "reference", parts, line };
}
function stringExpression(value: string, line: number): Expr {
  const parts: Expr[] = [];
  let cursor = 0;
  for (
    let start = value.indexOf("#{");
    start >= 0;
    start = value.indexOf("#{", cursor)
  ) {
    parts.push({
      type: "literal",
      value: value.slice(cursor, start),
      parts: [],
      line,
    });
    const marker = readCodeMarker(value, start);
    parts.push(reference(marker.body, line));
    cursor = marker.end;
  }
  parts.push({ type: "literal", value: value.slice(cursor), parts: [], line });
  return { type: "string", value, parts, line };
}
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
function calendarValue(
  value: CodeValue,
): { value: number; unit: number; format: (n: number) => string } | null {
  if (typeof value !== "string") return null;
  const date = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  if (date) {
    const [day, month, year] = date.slice(1).map(Number),
      d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    d.setUTCHours(0, 0, 0, 0);
    if (
      year < 1 ||
      d.getUTCFullYear() !== year ||
      d.getUTCMonth() !== month - 1 ||
      d.getUTCDate() !== day
    )
      throw new CodeError("Некорректная календарная дата");
    return {
      value: d.getTime(),
      unit: 86400000,
      format: (n) => {
        const result = new Date(n),
          y = result.getUTCFullYear();
        if (!Number.isFinite(n) || !Number.isFinite(y) || y < 1 || y > 9999)
          throw new CodeError("Дата за пределами 0001–9999");
        return `${String(result.getUTCDate()).padStart(2, "0")}.${String(result.getUTCMonth() + 1).padStart(2, "0")}.${String(y).padStart(4, "0")}`;
      },
    };
  }
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (
    time &&
    Number(time[1]) < 24 &&
    Number(time[2]) < 60 &&
    Number(time[3] ?? 0) < 60
  ) {
    const n =
      (Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3] ?? 0)) *
      1000;
    return {
      value: n,
      unit: 60000,
      format: (n) => {
        const d = new Date(((n % 86400000) + 86400000) % 86400000);
        return (
          `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` +
          (time[3] ? `:${String(d.getUTCSeconds()).padStart(2, "0")}` : "")
        );
      },
    };
  }
  return null;
}
export function safeCodeKey(key: string): string {
  if (forbidden.has(key)) throw new CodeError("Недопустимое имя свойства");
  return key;
}
export function safeCodeVariableName(key: string): string {
  if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(key) || key.length > 100)
    throw new CodeError("Имя переменной: буквы, цифры и _, до 100 символов");
  return safeCodeKey(key);
}
export function codeString(value: CodeValue | undefined): string {
  return value == null
    ? ""
    : typeof value === "object"
      ? JSON.stringify(value)
      : typeof value === "boolean"
        ? value
          ? "True"
          : "False"
        : String(value);
}
export function checkCodeValue(value: unknown): CodeValue {
  let count = 0;
  const visit = (v: unknown, depth: number): void => {
    if (++count > 6000 || depth > 24)
      throw new CodeError("Слишком большая вложенность данных");
    if (
      v !== null &&
      !["boolean", "number", "string", "object"].includes(typeof v)
    )
      throw new CodeError("Неподдерживаемый тип данных");
    if (typeof v === "number" && !Number.isFinite(v))
      throw new CodeError("Результат вычисления не является конечным числом");
    if (typeof v === "string" && v.length > 32768)
      throw new CodeError("Строка длиннее 32768 символов");
    if (v && typeof v === "object") {
      if (Object.keys(v).length > 1000)
        throw new CodeError("Не более 1000 элементов в коллекции");
      for (const [key, entry] of Object.entries(v)) {
        safeCodeKey(key);
        visit(entry, depth + 1);
      }
    }
  };
  visit(value, 0);
  if (JSON.stringify(value).length > 131072)
    throw new CodeError("Объём переменных превышает 128 КБ");
  return value as CodeValue;
}
function tokenize(source: string): Token[] {
  if (source.length > 32768) throw new CodeError("Максимум 32768 символов");
  const tokens: Token[] = [];
  let i = 0,
    line = 1,
    nesting = 0;
  const push = (value: string, kind: Token["kind"] = "symbol") =>
    tokens.push({ value, kind, line });
  while (i < source.length) {
    const c = source[i];
    if (c === "\r" || c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === "\n") {
      if (!nesting) push(";");
      i++;
      line++;
      continue;
    }
    if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) throw new CodeError("Закройте комментарий */", line);
      line += source.slice(i, end + 2).split("\n").length - 1;
      i = end + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      let value = "",
        closed = false;
      const quote = c;
      i++;
      while (i < source.length) {
        const ch = source[i++];
        if (ch === quote) {
          closed = true;
          break;
        }
        if (ch === "\n")
          throw new CodeError("Перенос внутри строкового литерала", line);
        if (ch === "\\") {
          const next = source[i++];
          const escapes: Record<string, string> = {
            n: "\n",
            r: "\r",
            t: "\t",
            b: "\b",
            f: "\f",
            "\\": "\\",
            "'": "'",
            '"': '"',
          };
          if (next === "u") {
            const hex = source.slice(i, i + 4);
            if (!/^[\da-f]{4}$/i.test(hex))
              throw new CodeError("Неверный Unicode escape", line);
            value += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          } else value += escapes[next] ?? `\\${next}`;
        } else value += ch;
      }
      if (!closed) throw new CodeError("Закройте кавычки", line);
      push(value, "string");
      continue;
    }
    if (source.startsWith("#{", i)) {
      const marker = readCodeMarker(source, i);
      push(marker.body, "reference");
      i = marker.end;
      continue;
    }
    const number = source
      .slice(i)
      .match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i);
    if (number) {
      push(number[0], "number");
      i += number[0].length;
      continue;
    }
    const word = source.slice(i).match(/^[\p{L}_][\p{L}\p{N}_]*/u);
    if (word) {
      push(word[0], "word");
      i += word[0].length;
      continue;
    }
    const op = source
      .slice(i)
      .match(/^(?:\*\*|==|!=|>=|<=|&&|\|\||\+=|-=|[.+\-*/%^=<>!(),;:{}\[\]])/);
    if (!op) throw new CodeError(`Неизвестный символ «${c}»`, line);
    push(op[0]);
    i += op[0].length;
    if (c === "(" || c === "[") {
      if (++nesting > 32)
        throw new CodeError("Слишком глубокое выражение", line);
    }
    if (c === ")" || c === "]") nesting--;
  }
  push("<eof>");
  return tokens;
}
const precedence: Record<string, number> = {
  or: 1,
  OR: 1,
  "||": 1,
  and: 2,
  AND: 2,
  "&&": 2,
  "==": 3,
  "!=": 3,
  ">": 4,
  "<": 4,
  ">=": 4,
  "<=": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
  "^": 8,
  "**": 8,
};
class Parser {
  private i = 0;
  private depth = 0;
  private nodes = 0;
  constructor(private tokens: Token[]) {}
  peek() {
    return this.tokens[this.i];
  }
  at(s: string) {
    return (
      this.peek().value === s &&
      !["string", "reference"].includes(this.peek().kind)
    );
  }
  take() {
    return this.tokens[this.i++];
  }
  accept(s: string) {
    if (this.at(s)) {
      this.i++;
      return true;
    }
    return false;
  }
  need(s: string) {
    if (!this.accept(s))
      throw new CodeError(`Ожидается «${s}»`, this.peek().line);
  }
  separators() {
    while (this.accept(";")) {}
  }
  expr(min = 0): Expr {
    if (++this.depth > 48 || ++this.nodes > 6000)
      throw new CodeError("Слишком сложное выражение", this.peek().line);
    const token = this.take();
    const line = token.line;
    let e: Expr;
    if (token.kind === "number")
      e = { type: "literal", value: Number(token.value), parts: [], line };
    else if (token.kind === "string") e = stringExpression(token.value, line);
    else if (token.kind === "reference") e = reference(token.value, line);
    else if (["-", "+", "!", "not", "NOT"].includes(token.value))
      e = { type: "unary", value: token.value, parts: [this.expr(7)], line };
    else if (token.value === "(") {
      e = this.expr();
      this.need(")");
    } else if (token.value === "[") {
      const parts: Expr[] = [];
      this.separators();
      while (!this.at("]")) {
        parts.push(this.expr());
        this.separators();
        if (!this.accept(",")) break;
        this.separators();
      }
      this.need("]");
      e = { type: "array", parts, line };
    } else if (token.value === "{") {
      const parts: Expr[] = [];
      this.separators();
      while (!this.at("}")) {
        parts.push(this.expr());
        this.need(":");
        this.separators();
        parts.push(this.expr());
        this.separators();
        if (!this.accept(",")) break;
        this.separators();
      }
      this.need("}");
      e = { type: "object", parts, line };
    } else if (token.kind === "word")
      e = {
        type: "variable",
        value: safeCodeKey(token.value),
        parts: [],
        line,
      };
    else throw new CodeError("Ожидается значение", line);
    while (true) {
      if (this.accept(".")) {
        const scope = String(e.value),
          key = this.take();
        if (
          e.type !== "variable" ||
          !["project", "проект", "client", "клиент"].includes(scope) ||
          key.kind !== "word"
        )
          throw new CodeError(
            "Через точку доступны только project.переменная и client.переменная",
            line,
          );
        e = {
          type: "variable",
          value:
            (scope === "project" || scope === "проект" ? "project." : "") +
            safeCodeKey(key.value),
          parts: [],
          line,
        };
        continue;
      }
      if (this.accept("[")) {
        const index = this.expr();
        this.need("]");
        e = { type: "index", parts: [e, index], line };
        continue;
      }
      if (this.accept("(")) {
        if (e.type !== "variable")
          throw new CodeError(
            "Вызвать можно только функцию из справочника",
            line,
          );
        const parts: Expr[] = [];
        while (!this.at(")")) {
          parts.push(this.expr());
          if (!this.accept(",")) break;
        }
        this.need(")");
        e = { type: "call", value: e.value, parts, line };
        continue;
      }
      const op = this.peek().value,
        power = precedence[op];
      if (!power || power < min || this.peek().kind === "string") break;
      this.take();
      e = {
        type: "binary",
        value: op,
        parts: [e, this.expr(power + (["**", "^"].includes(op) ? 0 : 1))],
        line,
      };
    }
    this.depth--;
    return e;
  }
  simple(): Stmt {
    const line = this.peek().line;
    const local = this.accept("local");
    if (this.at("del") && this.tokens[this.i + 1]?.value !== "(") {
      this.take();
      return { type: "delete", line, target: this.expr() };
    }
    const target = this.expr();
    if (["=", "+=", "-="].includes(this.peek().value)) {
      const op = this.take().value;
      if (op === "=" && (this.at(";") || this.at("<eof>") || this.at("}")))
        return { type: "delete", line, target };
      if (
        !["variable", "reference", "index"].includes(target.type) ||
        (local && target.type !== "variable")
      )
        throw new CodeError("Неверная цель присваивания", line);
      return { type: "assign", line, target, op, expr: this.expr(), local };
    }
    if (local) throw new CodeError("После local нужно присваивание", line);
    return { type: "expr", line, expr: target };
  }
  block(): Stmt[] {
    this.separators();
    this.need("{");
    const result = this.program(true);
    this.need("}");
    return result;
  }
  statement(): Stmt {
    const line = this.peek().line;
    if (this.at("if") || this.at("IF")) {
      // An if(condition,a,b) at statement position remains a function call.
      const save = this.i;
      this.take();
      this.need("(");
      const condition = this.expr();
      if (this.at(",")) {
        this.i = save;
        return this.simple();
      }
      this.need(")");
      const body = this.block();
      this.separators();
      let other: Stmt[] = [];
      if (this.accept("else")) {
        other =
          this.at("if") || this.at("IF") ? [this.statement()] : this.block();
      }
      return { type: "if", line, expr: condition, body, other };
    }
    if (this.accept("while")) {
      this.need("(");
      const expr = this.expr();
      this.need(")");
      return { type: "while", line, expr, body: this.block() };
    }
    if (this.accept("for")) {
      this.need("(");
      const init = this.at(";") ? undefined : this.simple();
      this.need(";");
      const expr = this.at(";") ? undefined : this.expr();
      this.need(";");
      const after = this.at(")") ? undefined : this.simple();
      this.need(")");
      return { type: "for", line, expr, init, after, body: this.block() };
    }
    if (this.at("break") || this.at("continue"))
      return { type: this.take().value, line };
    return this.simple();
  }
  program(block = false): Stmt[] {
    if (++this.depth > 32)
      throw new CodeError("Слишком глубокое вложение блоков", this.peek().line);
    const stmts: Stmt[] = [];
    this.separators();
    while (!this.at("<eof>") && !(block && this.at("}"))) {
      stmts.push(this.statement());
      this.separators();
    }
    this.depth--;
    return stmts;
  }
}
export function validateCode(source: string): string | null {
  try {
    new Parser(tokenize(source)).program();
    return null;
  } catch (error) {
    return error instanceof CodeError
      ? error.message
      : "Не удалось разобрать Код";
  }
}
export type CodeOptions = {
  functions?: Record<string, CodeFunction>;
  external?: (
    name: string,
    args: CodeValue[],
    variables: CodeVariables,
  ) => CodeValue;
  now?: number;
  random?: () => number;
  builtins?: CodeVariables;
  defaults?: CodeVariables;
};
export function evaluateCodeExpression(
  source: string,
  variables: CodeVariables = {},
  options: CodeOptions = {},
): CodeValue {
  const parser = new Parser(tokenize(source));
  parser.expr();
  if (!parser.at("<eof>"))
    throw new CodeError("В подстановке допустимо одно выражение");
  let result = "__flowbot_result";
  while (
    Object.hasOwn(variables, result) ||
    Object.hasOwn(options.builtins ?? {}, result)
  )
    result += "_";
  return executeCode(
    `${result} = ${source}`,
    {},
    { ...options, builtins: { ...options.builtins, ...variables } },
  )[result];
}
export function executeCode(
  source: string,
  initial: CodeVariables = {},
  options: CodeOptions = {},
): CodeVariables {
  const program = new Parser(tokenize(source)).program();
  const vars = structuredClone(initial),
    locals: CodeVariables = Object.create(null);
  checkCodeValue(vars);
  let operations = 0,
    iterations = 0,
    loopDepth = 0;
  const started = performance.now();
  const tick = (line: number) => {
    if (++operations > 20000 || performance.now() - started > 1000)
      throw new CodeError("Превышен лимит вычислений", line);
  };
  const get = (name: string): CodeValue =>
    Object.hasOwn(locals, name)
      ? locals[name]
      : Object.hasOwn(options.builtins ?? {}, name)
        ? options.builtins![name]
        : Object.hasOwn(vars, name)
          ? vars[name]
          : !name.startsWith("project.") &&
              Object.hasOwn(vars, `project.${name}`)
            ? vars[`project.${name}`]
            : Object.hasOwn(options.defaults ?? {}, name)
              ? options.defaults![name]
              : ((
                  {
                    True: true,
                    False: false,
                    true: true,
                    false: false,
                    None: null,
                    null: null,
                    E: Math.E,
                    PI: Math.PI,
                  } as CodeVariables
                )[name] ?? null);
  const numeric = (v: CodeValue) =>
    typeof v === "number" ||
    (typeof v === "string" &&
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim()));
  const number = (v: CodeValue, line: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new CodeError("Ожидается число", line);
    return n;
  };
  const compare = (a: CodeValue, b: CodeValue) => {
    const date = (v: CodeValue) =>
      typeof v === "string" && /^\d{2}\.\d{2}\.\d{4}$/.test(v)
        ? v.split(".").reverse().join("")
        : typeof v === "string" && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(v)
          ? v.padStart(v.length === 4 ? 5 : v.length, "0")
          : v;
    const x = date(a),
      y = date(b);
    if (numeric(x) && numeric(y)) return Math.sign(Number(x) - Number(y));
    return x === y
      ? 0
      : typeof x === "string" && typeof y === "string"
        ? x < y
          ? -1
          : 1
        : number(x, 1) < number(y, 1)
          ? -1
          : 1;
  };
  const referenceKey = (e: Expr): string =>
    variableName(
      e.parts
        .map((part) => {
          const value = codeString(evaluate(part));
          // Dynamic fragments may select a name, but cannot change its static scope.
          if (part.type === "reference" && !/^[\p{L}\p{N}_]*$/u.test(value))
            throw new CodeError(
              "Недопустимое имя вложенной переменной",
              e.line,
            );
          return value;
        })
        .join(""),
      e.line,
    );
  const evaluate = (e: Expr): CodeValue => {
    tick(e.line);
    let result: CodeValue;
    const a = () => evaluate(e.parts[0]),
      b = () => evaluate(e.parts[1]);
    switch (e.type) {
      case "literal":
        result = e.value as CodeValue;
        break;
      case "string":
        result = e.parts.map((part) => codeString(evaluate(part))).join("");
        break;
      case "reference":
        result = get(referenceKey(e));
        break;
      case "variable":
        result = get(e.value as string);
        break;
      case "array":
        result = e.parts.map(evaluate);
        break;
      case "object": {
        const obj: CodeVariables = Object.create(null);
        for (let i = 0; i < e.parts.length; i += 2)
          obj[safeCodeKey(codeString(evaluate(e.parts[i])))] = evaluate(
            e.parts[i + 1],
          );
        result = obj;
        break;
      }
      case "index": {
        const obj = a(),
          key = safeCodeKey(codeString(b()));
        result =
          Array.isArray(obj) && Number.isInteger(Number(key)) && Number(key) < 0
            ? (obj[obj.length + Number(key)] ?? null)
            : obj !== null && typeof obj === "object" && Object.hasOwn(obj, key)
              ? (obj as CodeVariables)[key]
              : typeof obj === "string"
                ? (Array.from(obj)[Number(key)] ?? null)
                : null;
        break;
      }
      case "unary":
        result = ["!", "not", "NOT"].includes(e.value as string)
          ? !a()
          : e.value === "-"
            ? -number(a(), e.line)
            : number(a(), e.line);
        break;
      case "binary": {
        const op = e.value,
          x = a();
        if (["and", "AND", "&&"].includes(op as string)) {
          result = Boolean(x) && Boolean(b());
          break;
        }
        if (["or", "OR", "||"].includes(op as string)) {
          result = Boolean(x) || Boolean(b());
          break;
        }
        const y = b();
        if (op === "+" || op === "-") {
          const left = calendarValue(x),
            right = calendarValue(y);
          if (left && right && op === "-") {
            if (left.unit !== right.unit)
              throw new CodeError("Нельзя вычитать дату из времени", e.line);
            result = (left.value - right.value) / left.unit;
            break;
          }
          if (left && !right && Number.isFinite(Number(y))) {
            result = left.format(
              left.value + Number(y) * left.unit * (op === "-" ? -1 : 1),
            );
            break;
          }
        }
        if (op === "==" || op === "!=") {
          const equal =
            JSON.stringify(x) === JSON.stringify(y) ||
            (x != null &&
              y != null &&
              codeString(x) !== "" &&
              codeString(y) !== "" &&
              Number.isFinite(Number(x)) &&
              Number(x) === Number(y));
          result = op === "==" ? equal : !equal;
          break;
        }
        if ([">", "<", ">=", "<="].includes(op as string)) {
          const cmp = compare(x, y);
          result =
            op === ">"
              ? cmp > 0
              : op === "<"
                ? cmp < 0
                : op === ">="
                  ? cmp >= 0
                  : cmp <= 0;
          break;
        }
        const n = () => number(x, e.line),
          m = () => number(y, e.line);
        result =
          op === "+"
            ? numeric(x) && numeric(y)
              ? n() + m()
              : typeof x === "string" || typeof y === "string"
                ? codeString(x) + codeString(y)
                : n() + m()
            : op === "-"
              ? n() - m()
              : op === "*"
                ? n() * m()
                : op === "/"
                  ? n() / m()
                  : op === "%"
                    ? n() % m()
                    : n() ** m();
        break;
      }
      case "call": {
        const name = e.value as string;
        if (name.toLowerCase() === "if") {
          if (e.parts.length !== 3)
            throw new CodeError("if принимает 3 аргумента", e.line);
          result = evaluate(e.parts[evaluate(e.parts[0]) ? 1 : 2]);
          break;
        }
        const args = e.parts.map(evaluate);
        if (options.functions && Object.hasOwn(options.functions, name))
          result = options.functions[name](...args);
        else if (options.external) result = options.external(name, args, vars);
        else throw new CodeError(`Неизвестная функция «${name}»`, e.line);
        break;
      }
      default:
        throw new CodeError("Неизвестное выражение", e.line);
    }
    return checkCodeValue(result);
  };
  const set = (
    target: Expr,
    value: CodeValue,
    local = false,
    remove = false,
  ): void => {
    if (target.type === "variable" || target.type === "reference") {
      const key =
        target.type === "reference"
          ? referenceKey(target)
          : safeCodeKey(target.value as string);
      if (Object.hasOwn(options.builtins ?? {}, key))
        throw new CodeError(
          `Служебная переменная «${key}» доступна только для чтения`,
          target.line,
        );
      const store = local || Object.hasOwn(locals, key) ? locals : vars;
      if (remove) delete store[key];
      else store[key] = structuredClone(value);
    } else if (target.type === "index") {
      const root = target.parts[0];
      const obj = evaluate(root);
      const key = safeCodeKey(codeString(evaluate(target.parts[1])));
      if (!obj || typeof obj !== "object")
        throw new CodeError(
          "Присваивание требует массив или словарь",
          target.line,
        );
      const copy = structuredClone(obj);
      if (Array.isArray(copy)) {
        const rawIndex = Number(key),
          index = rawIndex < 0 ? copy.length + rawIndex : rawIndex;
        if (!Number.isInteger(index) || index < 0 || index >= copy.length)
          throw new CodeError("Индекс за пределами массива", target.line);
        if (remove) copy.splice(index, 1);
        else copy[index] = structuredClone(value);
      } else if (remove) delete copy[key];
      else copy[key] = structuredClone(value);
      set(root, checkCodeValue(copy));
    } else throw new CodeError("Недопустимая цель присваивания", target.line);
    if (Object.keys(vars).length > 200)
      throw new CodeError("Не более 200 переменных", target.line);
    checkCodeValue(vars);
  };
  const run = (stmts: Stmt[]): "break" | "continue" | undefined => {
    for (const s of stmts) {
      tick(s.line);
      if (s.type === "break" || s.type === "continue") {
        if (!loopDepth)
          throw new CodeError("Оператор допустим только внутри цикла", s.line);
        return s.type;
      }
      if (s.type === "assign") {
        let value = evaluate(s.expr!);
        if (s.op !== "=") {
          const old = evaluate(s.target!);
          value =
            s.op === "+=" &&
            !(numeric(old) && numeric(value)) &&
            (typeof old === "string" || typeof value === "string")
              ? codeString(old) + codeString(value)
              : number(old, s.line) +
                (s.op === "-=" ? -1 : 1) * number(value, s.line);
        }
        // Salebot clears a persisted variable with either `name =` or `name = ""`.
        set(
          s.target!,
          checkCodeValue(value),
          s.local,
          s.op === "=" &&
            value === "" &&
            !s.local &&
            s.target!.type !== "index" &&
            !Object.hasOwn(
              locals,
              s.target!.type === "reference"
                ? referenceKey(s.target!)
                : (s.target!.value as string),
            ),
        );
      } else if (s.type === "delete") set(s.target!, null, false, true);
      else if (s.type === "expr") evaluate(s.expr!);
      else if (s.type === "if") {
        const signal = run(evaluate(s.expr!) ? s.body! : s.other!);
        if (signal) return signal;
      } else {
        const index =
          s.init?.target?.type === "variable"
            ? (s.init.target.value as string)
            : s.init?.target?.type === "reference"
              ? referenceKey(s.init.target)
              : null;
        const saved =
          index && Object.hasOwn(locals, index) ? locals[index] : undefined;
        if (index) locals[index] = get(index);
        if (s.init) run([s.init]);
        loopDepth++;
        try {
          while ((!s.expr || evaluate(s.expr)) && iterations < 256) {
            iterations++;
            const signal = run(s.body!);
            if (signal === "break") break;
            if (s.after) run([s.after]);
          }
        } finally {
          loopDepth--;
          if (index) {
            if (saved === undefined) delete locals[index];
            else locals[index] = saved;
          }
        }
      }
    }
    return undefined;
  };
  run(program);
  if (Object.keys(vars).length > 200)
    throw new CodeError("Не более 200 переменных");
  checkCodeValue(vars);
  return vars;
}
