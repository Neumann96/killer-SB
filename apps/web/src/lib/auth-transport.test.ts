import { afterEach, expect, it, vi } from "vitest";
import { api } from "./collaboration-client";
import config from "../../next.config";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("keeps HSTS in a production build even when APP_URL is supplied only at runtime", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_URL", undefined);
  const headers = (await config.headers!()).flatMap((rule) => rule.headers);
  expect(
    headers.find((header) => header.key === "Strict-Transport-Security")?.value,
  ).toMatch(/max-age=[1-9]\d*/);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("APP_URL", "http://127.0.0.1:3002");
  expect(
    (await config.headers!())
      .flatMap((rule) => rule.headers)
      .some((header) => header.key === "Strict-Transport-Security"),
  ).toBe(false);
});
it("never sends credentials to a remote HTTP origin, even before fetch", async () => {
  const transport = vi.fn();
  vi.stubGlobal("fetch", transport);
  for (const path of ["auth/login", "auth/register"]) {
    vi.stubGlobal("window", {
      location: { protocol: "http:", hostname: "flowbot.example" },
    });
    await expect(
      api(path, { email: "qa@example.test", password: "TEST_PRIVATE_VALUE" }),
    ).rejects.toMatchObject({ status: 403 });
  }
  expect(transport).not.toHaveBeenCalled();
});
it("sends credentials in a JSON body to the same-origin auth route and does not persist them", async () => {
  const storage = { setItem: vi.fn() };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("window", {
    location: { protocol: "https:", hostname: "flowbot.example" },
  });
  const transport = vi.fn(
    async () => new Response(JSON.stringify({ user: { id: "qa" } })),
  );
  vi.stubGlobal("fetch", transport);
  const credentials = {
    email: "qa@example.test",
    password: "TEST_PRIVATE_VALUE",
  };
  await api("auth/login", credentials);
  const [url, init] = transport.mock.calls[0] as unknown as [
    string,
    RequestInit,
  ];
  expect(url).toBe("/api/collaboration/auth/login");
  expect(url).not.toContain(credentials.password);
  expect(init.method).toBe("POST");
  expect(JSON.parse(String(init.body))).toEqual(credentials);
  expect(storage.setItem).not.toHaveBeenCalled();
});
