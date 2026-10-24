import { describe, it, expect } from "vitest";
import { executeCode, validateCode, CodeError } from "./code";
import { createCodeFunctions } from "./code-functions";
const functions = createCodeFunctions({
  now: Date.parse("2024-02-29T12:00:00Z"),
  zone: "Europe/Berlin",
  random: () => 0.5,
});
const run = (code: string, initial = {}) =>
  executeCode(code, initial, { functions });
describe("Flowbot Code", () => {
  it("evaluates Salebot style assignments, lazy conditions and Cyrillic variables", () => {
    expect(
      run(
        '/* hello */\nцена=100\nqty=3\nresult=if(qty>2, цена*qty, missing())\ntext="Итого #{result}"',
      ),
    ).toMatchObject({ result: 300, text: "Итого 300" });
    expect(run("a = False && missing()\nb = True || missing()")).toEqual({
      a: false,
      b: true,
    });
  });
  it("uses numeric variable values in arithmetic and comparisons regardless of quotes", () => {
    expect(
      run(`price = '100.5'
quantity = '2'
counter = '2'
counter += 1
total = price + quantity
sum = #{price} + #{quantity}
smaller = '2' < '10'
equal = '2' <= 2
larger = '10' > '2'
label = 'Заказ ' + quantity
power = -2^2
greeting = 'Привет'
greeting += ', мир!'`),
    ).toMatchObject({
      total: 102.5,
      counter: 3,
      sum: 102.5,
      smaller: true,
      equal: true,
      larger: true,
      label: "Заказ 2",
      power: -4,
      greeting: "Привет, мир!",
    });
  });
  it("resolves nested Salebot variable names as typed data in code and strings", () => {
    expect(
      run(`i = 1
test1 = 2
q2 = [10, 20]
local data = #{q#{test#{i}}}
total = data[0] + data[1]
text = 'Ответ: #{q#{test#{i}}}'
client.имя = 'Аня'
project.валюта = 'RUB'
hello = '#{client.имя}: #{total} #{проект.валюта}'
safe = if(True, 'ok', '#{missing#{missing}}')`),
    ).toMatchObject({
      total: 30,
      text: "Ответ: [10,20]",
      hello: "Аня: 30 RUB",
      safe: "ok",
    });
    expect(
      run('text="#{value}"', { value: "#{secret}", secret: "private" }).text,
    ).toBe("#{secret}");
    expect(() => run('x="#{v#{i}}"', { i: "constructor" })).not.toThrow();
    expect(() => run('x="#{#{key}}"', { key: "constructor" })).toThrow(/имя/);
    expect(() => run('x="#{#{key}}"', { key: "x()" })).toThrow(/имя/);
    expect(() => run("#{#{key}}=1", { key: "project.counter" })).toThrow(/имя/);
    expect(validateCode("x=#{q#{i}")).toMatch(/подстановка/);
    expect(validateCode('x="#{a'.repeat(40))).not.toBeNull();
  });
  it("clears variables with empty assignments or empty strings, including explicit scopes", () => {
    expect(
      run(
        `client.old = ''
project.old = ""
bare =
keep = {'empty': ''}
local temp = ''
temp = ''
shown = 'x#{temp}x'`,
        { old: 1, "project.old": 2, bare: 3, temp: "saved" },
      ),
    ).toEqual({
      temp: "saved",
      keep: { empty: "" },
      shown: "xx",
    });
  });
  it("runs bounded loops, break, continue and local scopes", () => {
    const vars = run(
      "local tmp=3\nsum=0\nfor(i=0;i<10;i+=1){ if(i==2){continue}\n if(i==5){break}\n sum+=i }\nwhile(sum<20){sum+=tmp}",
      { tmp: 90, i: 70 },
    );
    expect(vars).toEqual({ tmp: 90, i: 70, sum: 20 });
    expect(run("n=0\nwhile(True){ n+=1 }\ndone=True")).toEqual({
      n: 256,
      done: true,
    });
    expect(run("sum=0\nfor(#{i}=0; #{i}<3; #{i}+=1){sum+=#{i}}")).toEqual({
      sum: 3,
    });
  });
  it("handles JSON, indexed writes, multiline expressions and immutable collection functions", () => {
    const vars = run(
      'items=[1,\n 2,3]\ncfg={\n"a":items,\n"name":"hi"\n}\ncfg["a"][1]=7\nnew=append(items,4)\ndel items[0]\nn=arr_len(cfg)',
    );
    expect(vars).toMatchObject({
      items: [2, 3],
      cfg: { a: [1, 7, 3], name: "hi" },
      new: [1, 2, 3, "4"],
      n: 2,
    });
  });
  it("blocks server access, prototype traversal, recursion and resource exhaustion", () => {
    for (const code of [
      "x=process.env",
      'x=constructor("return process")()',
      'x={"__proto__":{}}',
      'x=[1]["constructor"]',
      "x=unknown()",
      "x=1/0",
      'x="a"\nx=concat(x,x,x)\n'.repeat(2000),
    ])
      expect(() => run(code)).toThrow();
    expect(() =>
      executeCode("platform_id=2", {}, { builtins: { platform_id: 1 } }),
    ).toThrow(/только для чтения/);
    expect(validateCode("x=(1+")).toMatch(/строка/);
  });
  it("preserves input data when a program fails", () => {
    const input = { n: 4 };
    expect(() => run("n+=1\nx=unknown()", input)).toThrow(CodeError);
    expect(input).toEqual({ n: 4 });
  });
  it("supports text, numeric, Unicode and safe regex functions", () => {
    expect(
      run(
        'a=substring("😀Привет",1,-1)\nb=base64decode(base64("Привет 😀"))\nc=findall("(a+)","aa bb a")\nd=round(1.888888,2)\ne=normalizePhone("8 (999) 000-00-00")',
      ),
    ).toMatchObject({
      a: "Приве",
      b: "Привет 😀",
      c: ["aa", "a"],
      d: 1.89,
      e: "79990000000",
    });
    expect(functions.findall("(a+)+$", "a".repeat(1000) + "!")).toEqual([]);
    expect(functions.similar("привет", "превет")).toBe(true);
  });
  it("uses a fixed clock and explicit timezone for dates and DST", () => {
    expect(
      run('a=[1,2,3]\na[-1]=9\nlast=a[-1]\nd="28.02.2024"+1\nt="23:50"+20'),
    ).toMatchObject({ a: [1, 2, 9], last: 9, d: "29.02.2024", t: "00:10" });
    expect(() => run('d="31.02.2024"+1')).toThrow(/дата/);
    expect(() => run('d="31.12.9999"+1')).toThrow(/пределами/);
    expect(functions.addYear("29.02.2024", 1)).toBe("28.02.2025");
    expect(functions.addMonth("31.01.2024", 1)).toBe("29.02.2024");
    expect(functions.get_datetime("%H:%M")).toBe("13:00");
    expect(
      functions.convert_datetime("2011-11-03", "%Y-%m-%d", "%Y/%m/%d"),
    ).toBe("2011/11/03");
    expect(functions.month_date(31)).toBe("31.03.2024");
  });
});
