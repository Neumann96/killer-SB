import { DateTime } from "luxon";
import { RE2JS } from "re2js";
import { md5, sha1 } from "@noble/hashes/legacy.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  CodeError,
  codeString as str,
  safeCodeKey,
  type CodeValue as V,
  type CodeVariables,
  type CodeFunction,
} from "./code";

const num = (v: V | undefined) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new CodeError("Ожидается число");
  return n;
};
const integer = (v: V | undefined) => Math.trunc(num(v));
const json = (v: V | undefined): V => {
  if (typeof v !== "string") return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    throw new CodeError("Ожидается массив или словарь JSON");
  }
};
const array = (v: V | undefined): V[] => {
  const a = json(v);
  if (!Array.isArray(a)) throw new CodeError("Ожидается массив");
  return a;
};
const dict = (v: V | undefined): CodeVariables => {
  const a = json(v);
  if (!a || typeof a !== "object" || Array.isArray(a))
    throw new CodeError("Ожидается словарь");
  return a;
};
const eq = (a: V, b: V) => JSON.stringify(a) === JSON.stringify(b);
const cmp = (a: V, b: V) =>
  typeof a === "number" && typeof b === "number"
    ? a - b
    : str(a).localeCompare(str(b), "ru", { numeric: true });
const own = (v: CodeVariables, key: V | undefined) =>
  Object.hasOwn(v, safeCodeKey(str(key))) ? v[str(key)] : null;
export type FunctionHelp = {
  name: string;
  signature: string;
  group: string;
  source: string;
};
export const codeFunctionHelp: FunctionHelp[] = [];
const root =
  "https://salebot.pro/docs/chatbots-peremennye-i-funkcii-kalkulyator";
export function createCodeFunctions(
  options: { now?: number; zone?: string; random?: () => number } = {},
): Record<string, CodeFunction> {
  const functions: Record<string, CodeFunction> = Object.create(null);
  const now = DateTime.fromMillis(options.now ?? Date.now(), {
    zone: options.zone ?? "UTC",
    locale: "ru",
  });
  if (!now.isValid) throw new CodeError("Неизвестный часовой пояс");
  const random = options.random ?? Math.random;
  const add = (
    signature: string,
    group: string,
    path: string,
    min: number,
    max: number,
    fn: CodeFunction,
  ) => {
    const name = signature.slice(0, signature.indexOf("("));
    functions[name] = (...args) => {
      if (args.length < min || args.length > max)
        throw new CodeError(
          `${name}: ожидается ${min === max ? min : `${min}–${max}`} аргументов`,
        );
      return fn(...args);
    };
    if (!codeFunctionHelp.some((f) => f.name === name))
      codeFunctionHelp.push({ name, signature, group, source: root + path });
  };
  const math = (
    signature: string,
    min: number,
    max: number,
    fn: CodeFunction,
  ) => add(signature, "Математика", "-matematicheskie-funkcii", min, max, fn);
  for (const [name, hash] of Object.entries({ md5, sha1, sha256 }))
    math(`${name}(text)`, 1, 1, (a) => bytesToHex(hash(utf8ToBytes(str(a)))));
  add(
    "hmac_hexdigest(secret_key, message, hash_type)",
    "Строки",
    "-dlya-raboty-so-strokami",
    3,
    3,
    (key, message, type) => {
      const hashes = { md5, sha1, sha256, sha512 };
      const hash = Object.hasOwn(hashes, str(type))
        ? hashes[str(type) as keyof typeof hashes]
        : null;
      if (!hash) throw new CodeError("hash_type: sha256, md5, sha512 или sha1");
      return bytesToHex(
        hmac(hash, utf8ToBytes(str(key)), utf8ToBytes(str(message))),
      );
    },
  );
  for (const name of [
    "abs",
    "ceil",
    "floor",
    "exp",
    "sqrt",
    "sin",
    "cos",
    "tan",
    "asin",
    "acos",
    "atan",
  ] as const)
    math(`${name}(number)`, 1, 1, (x) => Math[name](num(x)));
  math("int(number)", 1, 1, (x) => integer(x));
  math("is_int(value)", 1, 1, (x) => /^[+-]?\d+$/.test(str(x).trim()));
  math(
    "is_float(value)",
    1,
    1,
    (x) => str(x).trim() !== "" && Number.isFinite(Number(x)),
  );
  math("pow(number, power)", 2, 2, (a, b) => num(a) ** num(b));
  math("pyt(a, b)", 2, 2, (a, b) => Math.hypot(num(a), num(b)));
  math("atan2(y, x)", 2, 2, (a, b) => Math.atan2(num(a), num(b)));
  math(
    "log(number, base=E)",
    1,
    2,
    (x, b) => Math.log(num(x)) / Math.log(b == null ? Math.E : num(b)),
  );
  math("min(a, ...)", 1, 100, (...a) => Math.min(...a.map(num)));
  math("max(a, ...)", 1, 100, (...a) => Math.max(...a.map(num)));
  const round = (x: V, p: V = 0) => {
    const digits = integer(p);
    if (digits < -12 || digits > 12)
      throw new CodeError("Точность округления от -12 до 12");
    return Math.round((num(x) + Number.EPSILON) * 10 ** digits) / 10 ** digits;
  };
  math("round(number, digits=0)", 1, 2, round);
  math("customizable_round_multiply(a, b, digits)", 3, 3, (a, b, p) =>
    round(num(a) * num(b), p),
  );
  math("customizable_round_division(a, b, digits)", 3, 3, (a, b, p) =>
    round(num(a) / num(b), p),
  );
  math("fac(number)", 1, 1, (x) => {
    const n = integer(x);
    if (n < 0 || n > 170)
      throw new CodeError("Факториал: целое число от 0 до 170");
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  });
  math("random(low, high)", 2, 2, (a, b) => {
    const lo = Math.ceil(num(a)),
      hi = Math.floor(num(b));
    if (hi < lo) throw new CodeError("Верхняя граница меньше нижней");
    return lo + Math.floor(random() * (hi - lo + 1));
  });
  math("int_to_string(number, delimiter=' ')", 1, 2, (a, d = " ") =>
    str(integer(a)).replace(/\B(?=(\d{3})+(?!\d))/g, str(d)),
  );
  math("distance(lat1, lon1, lat2, lon2)", 4, 4, (a, b, c, d) => {
    const r = Math.PI / 180,
      x = num(a) * r,
      y = num(c) * r;
    return (
      6371 *
      2 *
      Math.asin(
        Math.sqrt(
          Math.sin((y - x) / 2) ** 2 +
            Math.cos(x) *
              Math.cos(y) *
              Math.sin(((num(d) - num(b)) * r) / 2) ** 2,
        ),
      )
    );
  });
  const text = (
    signature: string,
    min: number,
    max: number,
    fn: CodeFunction,
  ) => add(signature, "Строки", "-dlya-raboty-so-strokami", min, max, fn);
  text("substring(text, start, end)", 2, 3, (s, a, b) =>
    Array.from(str(s))
      .slice(integer(a), b == null ? undefined : integer(b))
      .join(""),
  );
  text("len(value)", 1, 1, (x) =>
    typeof x === "string"
      ? Array.from(x).length
      : x && typeof x === "object"
        ? Object.keys(x).length
        : 0,
  );
  text("contains(text, part, case_sensitive=True)", 2, 3, (a, b, c = true) =>
    c
      ? str(a).includes(str(b))
      : str(a).toLowerCase().includes(str(b).toLowerCase()),
  );
  text("startswith(text, part)", 2, 2, (a, b) => str(a).startsWith(str(b)));
  text("endswith(text, part)", 2, 2, (a, b) => str(a).endsWith(str(b)));
  text("concat(a, b, ...)", 2, 100, (...a) => a.map(str).join(""));
  text("splitter(text, delimiter, max_parts)", 2, 3, (a, b, n) =>
    str(a).split(str(b), n == null ? undefined : Math.max(0, integer(n))),
  );
  text("lower(text)", 1, 1, (a) => str(a).toLowerCase());
  text("upper(text)", 1, 1, (a) => str(a).toUpperCase());
  text("strip(text)", 1, 1, (a) => str(a).trim());
  text("capitalize(text)", 1, 1, (a) => {
    const s = Array.from(str(a).toLowerCase());
    return (s.shift()?.toUpperCase() ?? "") + s.join("");
  });
  text("title(text)", 1, 1, (a) =>
    str(a)
      .toLowerCase()
      .replace(
        /(^|[^\p{L}\p{N}])(\p{L})/gu,
        (_, space, ch) => space + ch.toUpperCase(),
      ),
  );
  text("normalizePhone(text)", 1, 1, (a) =>
    str(a).replace(/\D/g, "").replace(/^8/, "7"),
  );
  text("replace(text, from, to, count)", 3, 4, (a, b, c, n) => {
    const count = n == null ? 10000 : Math.max(0, integer(n)),
      parts = str(a).split(str(b));
    if (str(b) === "")
      throw new CodeError("Подстрока замены не должна быть пустой");
    return (
      parts.slice(0, count + 1).join(str(c)) +
      (parts.length > count + 1
        ? str(b) + parts.slice(count + 1).join(str(b))
        : "")
    );
  });
  text("urlencode(text)", 1, 1, (a) => encodeURIComponent(str(a)));
  text("urldecode(text)", 1, 1, (a) => {
    try {
      return decodeURIComponent(str(a));
    } catch {
      throw new CodeError("Неверная URL-кодировка");
    }
  });
  text("base64(text)", 1, 1, (a) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(str(a)))),
  );
  text("base64decode(text)", 1, 1, (a) => {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(atob(str(a)), (c) => c.charCodeAt(0)),
      );
    } catch {
      throw new CodeError("Неверный base64 UTF-8");
    }
  });
  text("tg_escape(text)", 1, 1, (a) =>
    str(a).replace(/[_*\[\]()~`>#+\-=|{}.!\\]/g, "\\$&"),
  );
  text("select_random_from_list(array)", 1, 1, (a) => {
    const list = array(a);
    return list[Math.floor(random() * list.length)] ?? null;
  });
  const collection = (
    signature: string,
    min: number,
    max: number,
    fn: CodeFunction,
  ) =>
    add(
      signature,
      "Массивы и словари",
      "-massivy-i-slovari-dlya-raboty-s-massivami",
      min,
      max,
      fn,
    );
  collection("arr_len(value)", 0, 1, (a) =>
    a == null
      ? 0
      : typeof json(a) === "object" && json(a) !== null
        ? Object.keys(json(a)!).length
        : -1,
  );
  collection(
    "get(value, key, default=None)",
    2,
    3,
    (a, k, d = null) => own(dict(a), k) ?? d,
  );
  collection("in_array(array, value)", 2, 2, (a, v) =>
    array(a).some((x) => eq(x, v)),
  );
  collection("append(array, value, json=False)", 2, 3, (a, v, j = false) => [
    ...array(a),
    j ? json(v) : str(v),
  ]);
  collection(
    "insert(array, index, value, json=False)",
    3,
    4,
    (a, i, v, j = false) => {
      const r = [...array(a)];
      r.splice(integer(i), 0, j ? json(v) : str(v));
      return r;
    },
  );
  collection("del(value, key)", 2, 2, (a, k) => {
    const r = structuredClone(json(a));
    if (Array.isArray(r)) r.splice(integer(k), 1);
    else if (r && typeof r === "object") delete r[safeCodeKey(str(k))];
    else throw new CodeError("Ожидается коллекция");
    return r;
  });
  collection("remove(array, value)", 2, 2, (a, v) =>
    array(a).filter((x) => !eq(x, v)),
  );
  collection("index(array, value)", 2, 2, (a, v) =>
    array(a).findIndex((x) => eq(x, v)),
  );
  collection("remove_duplicates(array)", 1, 1, (a) =>
    array(a).filter((x, i, all) => all.findIndex((y) => eq(x, y)) === i),
  );
  collection("cross_arr(a, b)", 2, 2, (a, b) =>
    array(a).filter((x) => array(b).some((y) => eq(x, y))),
  );
  collection("except_arr(a, b)", 2, 2, (a, b) =>
    array(a).filter((x) => !array(b).some((y) => eq(x, y))),
  );
  collection("sum_array(array)", 1, 1, (a) =>
    array(a).reduce<number>((s, x) => s + num(x), 0),
  );
  collection("array_slice(array, start, end)", 2, 3, (a, b, c) =>
    array(a).slice(integer(b), c == null ? undefined : integer(c)),
  );
  collection("shuffle_massive(array)", 1, 1, (a) => {
    const r = [...array(a)];
    for (let i = r.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [r[i], r[j]] = [r[j], r[i]];
    }
    return r;
  });
  collection("sort(value, descending=False)", 1, 2, (a, b = false) => {
    const v = json(a),
      direction = b ? -1 : 1;
    if (Array.isArray(v)) return [...v].sort((x, y) => cmp(x, y) * direction);
    return Object.fromEntries(
      Object.entries(dict(v)).sort(([x], [y]) => cmp(x, y) * direction),
    );
  });
  collection(
    "sort_by_value(dictionary, descending=False)",
    1,
    2,
    (a, b = false) =>
      Object.fromEntries(
        Object.entries(dict(a)).sort(
          ([, x], [, y]) => cmp(x, y) * (b ? -1 : 1),
        ),
      ),
  );
  collection("dict_keys_to_array(dictionary)", 1, 1, (a) =>
    Object.keys(dict(a)),
  );
  collection("dict_values_to_array(dictionary)", 1, 1, (a) =>
    Object.values(dict(a)),
  );
  collection("get_values_by_key(array, key)", 2, 2, (a, k) =>
    array(a).map((x) => own(dict(x), k)),
  );
  collection("exist_key(dictionary, key)", 2, 2, (a, k) =>
    Object.hasOwn(dict(a), safeCodeKey(str(k))),
  );
  collection("key_index(dictionary, key)", 2, 2, (a, k) =>
    Object.keys(dict(a)).indexOf(str(k)),
  );
  collection(
    "humanize(dictionary, delimiter=': ', start=0, end)",
    1,
    4,
    (a, d = ": ", b = 0, c) =>
      Object.entries(dict(a))
        .slice(integer(b), c == null ? undefined : integer(c))
        .map(([k, v]) => k + str(d) + str(v))
        .join("\n"),
  );
  collection(
    "massive_to_text(array, header='', numbered=False, delimiter1=';', delimiter2=')')",
    1,
    5,
    (a, header = "", numbered = false, d1 = ";", d2 = ")") =>
      (header ? str(header) + "\n" : "") +
      array(a)
        .map(
          (v, i) =>
            (numbered ? str(i + 1) + str(d2) + " " : "") + str(v) + str(d1),
        )
        .join("\n"),
  );
  collection(
    "tools_make_button_str_checker(values, key, in_line=1, button_type=0, with_numbers=1)",
    1,
    5,
    (a, key = null, inLine = 1, type = 0, numbers = 1) => {
      const values = array(a).map((x) => (key ? own(dict(x), key) : x)),
        columns = Math.max(1, Math.min(8, integer(inLine)));
      return {
        numbered_list: values.map((v, i) => `${i + 1}. ${str(v)}\n`).join(""),
        buttons: values.map((v, i) => ({
          type: Number(type) ? "inline" : "reply",
          text: str(v),
          line: Math.floor(i / columns),
          index_in_line: i % columns,
        })),
        checker: values
          .map((v, i) => str(v) + ";" + (numbers ? `${i + 1};` : ""))
          .join(""),
      };
    },
  );
  collection(
    "tools_check_user_input(values, input, key, return_key)",
    2,
    4,
    (a, input, key = null, returnKey = null) => {
      const values = array(a),
        index = values.findIndex(
          (v, i) =>
            str(key ? own(dict(v), key) : v) === str(input) ||
            str(i + 1) === str(input),
        );
      const value = values[index];
      return value == null
        ? null
        : returnKey
          ? own(dict(value), returnKey)
          : value;
    },
  );
  const regex = (
    signature: string,
    min: number,
    max: number,
    fn: CodeFunction,
  ) =>
    add(
      signature,
      "Регулярные выражения",
      "-dlya-raboty-s-regulyarnymi-vyrazheniyami",
      min,
      max,
      fn,
    );
  regex("findall(pattern, text, index)", 2, 3, (p, s, index) => {
    if (str(p).length > 1024)
      throw new CodeError("Регулярное выражение длиннее 1024 символов");
    try {
      const matcher = RE2JS.compile(str(p)).matcher(str(s)),
        out: V[] = [];
      while (matcher.find() && out.length < 1000) {
        const n = matcher.groupCount();
        out.push(
          n === 0
            ? matcher.group()
            : n === 1
              ? matcher.group(1)
              : Array.from({ length: n }, (_, i) => matcher.group(i + 1)),
        );
      }
      return index == null ? out : (out[integer(index)] ?? null);
    } catch (e) {
      if (e instanceof CodeError) throw e;
      throw new CodeError(
        "Неверное или неподдерживаемое регулярное выражение RE2",
      );
    }
  });
  regex("similar(a, b)", 2, 2, (a, b) => {
    const x = Array.from(str(a)),
      y = Array.from(str(b));
    if (x.length * y.length > 1000000)
      throw new CodeError("Слишком длинные строки для сравнения");
    let row = y.map((_, i) => i + 1);
    row.unshift(0);
    for (let i = 1; i <= x.length; i++) {
      const next = [i];
      for (let j = 1; j <= y.length; j++)
        next[j] = Math.min(
          next[j - 1] + 1,
          row[j] + 1,
          row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1),
        );
      row = next;
    }
    return row[y.length] / Math.max(1, x.length, y.length) < 0.3;
  });
  const parse = (a: V | undefined) => {
    const text = str(a);
    for (const format of [
      "dd.MM.yyyy HH:mm:ss",
      "dd.MM.yyyy HH:mm",
      "dd.MM.yyyy",
      "H:mm:ss",
      "H:mm",
    ]) {
      const dt = DateTime.fromFormat(text, format, {
        zone: now.zoneName!,
        locale: "ru",
      });
      if (dt.isValid)
        return text.includes(".")
          ? dt
          : now.set({
              hour: dt.hour,
              minute: dt.minute,
              second: dt.second,
              millisecond: 0,
            });
    }
    const iso = DateTime.fromISO(text, { zone: now.zoneName! });
    if (iso.isValid) return iso;
    throw new CodeError("Неверная дата или время");
  };
  const date = (
    signature: string,
    min: number,
    max: number,
    fn: CodeFunction,
  ) =>
    add(
      signature,
      "Даты и время",
      "-dlya-raboty-s-datami-i-vremenem",
      min,
      max,
      fn,
    );
  for (const [name, unit] of [
    ["addYear", "years"],
    ["addMonth", "months"],
    ["addDays", "days"],
    ["addMinutes", "minutes"],
  ] as const)
    date(`${name}(date, amount)`, 2, 2, (a, b) =>
      parse(a)
        .plus({ [unit]: num(b) })
        .toFormat(unit === "minutes" ? "HH:mm" : "dd.MM.yyyy"),
    );
  date("time_interval(start, end)", 2, 2, (a, b) => {
    const start = parse(a),
      end = parse(b);
    return start <= end
      ? now >= start && now <= end
      : now >= start || now <= end;
  });
  date("weekday_date(day, include_today=False)", 1, 2, (d, b = false) => {
    const day = integer(d);
    if (day < 1 || day > 7) throw new CodeError("День недели от 1 до 7");
    let days = (day - now.weekday + 7) % 7;
    if (!days && !b) days = 7;
    return now.plus({ days }).toFormat("dd.MM.yyyy");
  });
  date("month_date(day, include_today=False)", 1, 2, (d, b = false) => {
    const day = integer(d);
    if (day < 1 || day > 31) throw new CodeError("День месяца от 1 до 31");
    let target = now.set({ day: Math.min(day, now.daysInMonth!) });
    if (
      target.startOf("day") < now.startOf("day") ||
      (!b && target.hasSame(now, "day"))
    ) {
      const next = now.plus({ months: 1 });
      target = next.set({ day: Math.min(day, next.daysInMonth!) });
    }
    return target.toFormat("dd.MM.yyyy");
  });
  date("birthdate(date)", 1, 1, (a) => {
    const birth = parse(a);
    let target = now.set({
      month: birth.month,
      day: Math.min(
        birth.day,
        DateTime.local(now.year, birth.month, 1).daysInMonth!,
      ),
    });
    if (target.startOf("day") < now.startOf("day"))
      target = target.plus({ years: 1 });
    return target.toFormat("dd.MM.yyyy");
  });
  const formats: Record<string, string> = {
    Y: "yyyy",
    y: "yy",
    m: "MM",
    d: "dd",
    H: "HH",
    I: "hh",
    M: "mm",
    S: "ss",
    A: "cccc",
    a: "ccc",
    B: "MMMM",
    b: "MMM",
    j: "ooo",
    p: "a",
    z: "ZZZ",
    Z: "ZZZZ",
    w: "c",
  };
  const format = (dt: DateTime, f: string) =>
    f.replace(/%([A-Za-z%])/g, (_, key) => {
      if (key === "%") return "%";
      if (key === "s") return str(Math.floor(dt.toSeconds()));
      if (key === "f") return String(dt.millisecond * 1000).padStart(6, "0");
      if (key === "w") return str(dt.weekday % 7);
      if (!formats[key])
        throw new CodeError(`Формат %${key} не поддерживается`);
      return dt.toFormat(formats[key]);
    });
  date("get_datetime(format)", 1, 1, (f) => format(now, str(f)));
  date(
    "convert_datetime(date, input_format, output_format)",
    3,
    3,
    (a, input, output) => {
      const f = str(input);
      if (f === "%s")
        return format(
          DateTime.fromSeconds(num(a), { zone: now.zoneName!, locale: "ru" }),
          str(output),
        );
      const converted = f.replace(
        /%([A-Za-z])/g,
        (_, k) =>
          formats[k] ??
          (k === "f"
            ? "SSS"
            : (() => {
                throw new CodeError(`Формат %${k} не поддерживается`);
              })()),
      );
      const dt = DateTime.fromFormat(str(a), converted, {
        zone: now.zoneName!,
        locale: "ru",
      });
      if (!dt.isValid) throw new CodeError("Дата не соответствует формату");
      return format(dt, str(output));
    },
  );
  date("current_date_rus(days=0)", 0, 1, (d = 0) =>
    now.plus({ days: num(d) }).toFormat("d MMMM"),
  );
  date("date_rus(date, days=0)", 1, 2, (a, d = 0) =>
    parse(a)
      .plus({ days: num(d) })
      .toFormat("d MMMM"),
  );
  return functions;
}
export function codeDateVariables(
  now = Date.now(),
  zone = "UTC",
): CodeVariables {
  const date = DateTime.fromMillis(now, { zone });
  if (!date.isValid) throw new CodeError("Неизвестный часовой пояс");
  return {
    current_date: date.toFormat("dd.MM.yyyy"),
    current_time: date.toFormat("HH:mm"),
    next_day: date.plus({ days: 1 }).toFormat("dd.MM.yyyy"),
    weekday: date.weekday,
  };
}
createCodeFunctions({ now: 0 });
