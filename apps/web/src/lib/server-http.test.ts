import { afterEach, expect, it, vi } from "vitest";
import { checkLocal, secureCookies } from "./server-http";
afterEach(() => vi.unstubAllEnvs());
it("accepts only the configured production host and exact mutation origin behind a proxy", () => {
  vi.stubEnv("APP_URL", "https://flowbot.example");
  const request = (host: string, origin = "https://flowbot.example") =>
    new Request("http://localhost:3004/api/bots", {
      headers: {
        host,
        origin,
        "x-forwarded-host": "flowbot.example",
        "x-forwarded-proto": "https",
      },
    });
  expect(() => checkLocal(request("flowbot.example"), true)).not.toThrow();
  expect(secureCookies(request("flowbot.example"))).toBe(true);
  expect(() => checkLocal(request("evil.example"), true)).toThrow();
  expect(() =>
    checkLocal(request("flowbot.example", "https://evil.example"), true),
  ).toThrow();
  expect(() => checkLocal(request("flowbot.example:443"), true)).toThrow();
});
it("keeps unconfigured development access restricted to loopback", () => {
  vi.stubEnv("APP_URL", undefined);
  const request = new Request("http://127.0.0.1:3000/api/bots", {
    headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
  });
  expect(() => checkLocal(request, true)).not.toThrow();
  expect(secureCookies(request)).toBe(false);
  expect(() =>
    checkLocal(
      new Request("https://evil.example", {
        headers: { host: "evil.example" },
      }),
    ),
  ).toThrow();
});
