import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { LocalRepository } from "../../../../packages/server/src/index";
import { CollaborationRepository } from "../../../../packages/server/src/collaboration";
import {
  testDatabase,
  cleanTestDatabases,
} from "../../../../packages/server/src/test-database";
const active = vi.hoisted(() => ({
  repo: null as unknown as CollaborationRepository,
}));
vi.mock("@killer-sb/server/collaboration", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@killer-sb/server/collaboration")>()),
  getCollaborationRepository: () => active.repo,
}));
import { GET, POST } from "../app/api/collaboration/[[...path]]/route";
import { apiFailure, authClient, cookieToken, readBody } from "./server-http";
const input = {
  name: "Auth HTTP QA",
  email: "http-auth@example.test",
  password: "private test passphrase 2026",
};
const base = "https://flowbot.example";
let local: LocalRepository;
beforeEach(async () => {
  vi.stubEnv("APP_URL", base);
  local = new LocalRepository(await testDatabase(), randomBytes(32));
  active.repo = new CollaborationRepository(local);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await local?.db.close();
  await cleanTestDatabases();
});
function request(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(base + "/api/collaboration/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "flowbot.example",
      origin: base,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const context = (path: string) => ({
  params: Promise.resolve({ path: path.split("/") }),
});
describe("authentication HTTP boundary", () => {
  it("cancels a stalled credential body within a bounded time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const cancelled = vi.fn(),
      body = new ReadableStream({ cancel: cancelled });
    const request = new Request(base + "/api/collaboration/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      duplex: "half",
    } as RequestInit);
    const read = readBody(request, 8192, 5000),
      failure = expect(read).rejects.toMatchObject({ status: 408 });
    await vi.advanceTimersByTimeAsync(5001);
    await failure;
    expect(cancelled).toHaveBeenCalledOnce();
  });
  it("keeps passwords and tokens out of JSON and URL and sets a secure non-cacheable session cookie", async () => {
    const response = await POST(
      request("auth/register", input),
      context("auth/register"),
    );
    expect(response.status).toBe(200);
    const text = await response.text(),
      setCookie = response.headers.get("set-cookie")!;
    expect(text).not.toContain(input.password);
    expect(text).not.toMatch(/scrypt|salt|password|token/);
    expect(setCookie).toMatch(/^flowbot_session=[A-Za-z0-9_-]{43};/);
    for (const flag of [
      "HttpOnly",
      "SameSite=Strict",
      "Path=/",
      "Secure",
      "Max-Age=604800",
    ])
      expect(setCookie).toContain(flag);
    expect(setCookie).not.toContain("Domain=");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const cookie = setCookie.split(";")[0],
      status = await GET(
        request("auth", undefined, { cookie }),
        context("auth"),
      );
    expect((await status.json()).user.email).toBe(input.email);
    const loggedOut = await POST(
      request("auth/logout", {}, { cookie }),
      context("auth/logout"),
    );
    expect(loggedOut.status).toBe(200);
    expect(loggedOut.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(
      (
        await (
          await GET(request("auth", undefined, { cookie }), context("auth"))
        ).json()
      ).user,
    ).toBeNull();
  });
  it("denies forged/missing/null origins before parsing credentials or touching the account limit", async () => {
    for (const origin of ["https://evil.example", "null", ""]) {
      const response = await POST(
        request("auth/register", input, { origin }),
        context("auth/register"),
      );
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain(input.password);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(
      (await local.db.prepare("SELECT COUNT(*) AS n FROM auth_attempts").get())
        .n,
    ).toBe(0);
    expect(
      (await local.db.prepare("SELECT COUNT(*) AS n FROM accounts").get()).n,
    ).toBe(0);
  });
  it("rejects account paths that bypass the proxy's auth-location limiter and credentials in query strings", async () => {
    for (const path of [
      "auth/login/extra",
      "auth/register/extra",
      "auth/login?password=SECRET",
    ]) {
      const parts = path.split("?")[0];
      const response = await POST(request(path, input), context(parts));
      expect([400, 404]).toContain(response.status);
      expect(await response.text()).not.toContain("SECRET");
    }
    expect(
      (await local.db.prepare("SELECT COUNT(*) AS n FROM auth_attempts").get())
        .n,
    ).toBe(0);
  });
  it("requires HTTPS configuration for production login before accepting credentials", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_URL", "http://flowbot.example");
    const response = await POST(
      new Request("http://flowbot.example/api/collaboration/auth/register", {
        method: "POST",
        headers: {
          host: "flowbot.example",
          origin: "http://flowbot.example",
          "content-type": "application/json",
        },
        body: JSON.stringify(input),
      }),
      context("auth/register"),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(input.password);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
  it("limits auth bodies to 8 KiB with and without Content-Length", async () => {
    const oversized = { ...input, name: "x".repeat(8192) };
    for (const headers of [{}, { "content-length": "9000" }] as Record<
      string,
      string
    >[]) {
      const response = await POST(
        request("auth/register", oversized, headers),
        context("auth/register"),
      );
      expect(response.status).toBe(413);
      expect(await response.text()).not.toContain(input.password);
    }
    expect(
      (await local.db.prepare("SELECT COUNT(*) AS n FROM auth_attempts").get())
        .n,
    ).toBe(0);
  });
  it("uses the proxy-overwritten peer address, never a JSON client field or a forwarded chain", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(
      authClient(
        request("auth/login", input, { "x-forwarded-for": "203.0.113.7" }),
      ),
    ).toBe("203.0.113.7");
    expect(
      authClient(
        request("auth/login", input, { "x-forwarded-for": "2001:db8::0001" }),
      ),
    ).toBe(
      authClient(
        request("auth/login", input, { "x-forwarded-for": "2001:db8::1" }),
      ),
    );
    for (const source of ["evil, 203.0.113.7", "203.0.113.7, 198.51.100.8", ""])
      expect(
        authClient(request("auth/login", input, { "x-forwarded-for": source })),
      ).toBe("unattributed");
  });
  it("rejects duplicate or malformed session cookies and never accepts a session from URL parameters", async () => {
    const created = await active.repo.register(input),
      cookie = `flowbot_session=${created.token}`;
    expect(
      cookieToken(
        request("auth", undefined, { cookie: cookie + "; " + cookie }),
      ),
    ).toBeNull();
    expect(
      cookieToken(
        request("auth", undefined, { cookie: "flowbot_session=%00" }),
      ),
    ).toBeNull();
    expect(cookieToken(request("auth", undefined, { cookie }))).toBe(
      created.token,
    );
    const response = await GET(
      request(`auth?token=${created.token}`),
      context("auth"),
    );
    expect((await response.json()).user).toBeNull();
  });
  it("does not let another account read a project by substituting its ID, and logout invalidates API access", async () => {
    const owner = await active.repo.register(input),
      other = await active.repo.register({
        ...input,
        email: "other-auth@example.test",
      });
    const path = `projects/${owner.projects[0].id}`;
    expect(
      (
        await GET(
          request(path, undefined, {
            cookie: `flowbot_session=${other.token}`,
          }),
          context(path),
        )
      ).status,
    ).toBe(403);
    await active.repo.logout(owner.token);
    expect(
      (
        await GET(
          request(path, undefined, {
            cookie: `flowbot_session=${owner.token}`,
          }),
          context(path),
        )
      ).status,
    ).toBe(401);
  });
  it("rejects invalid JSON/media types with generic non-cacheable errors and exposes Retry-After for throttling", async () => {
    const response = await POST(
      new Request(base + "/api/collaboration/auth/register", {
        method: "POST",
        headers: {
          host: "flowbot.example",
          origin: base,
          "content-type": "application/json",
        },
        body: '{"password":"PRIVATE_SECRET"',
      }),
      context("auth/register"),
    );
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("PRIVATE_SECRET");
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(
      readBody(
        request("auth/register", input, {
          "content-type": "application/jsonp",
        }),
      ),
    ).rejects.toThrow();
    await local.db
      .prepare("INSERT INTO auth_attempts VALUES(?,?,?)")
      .run(
        local.privateLookup("register-source:local"),
        30,
        Date.now() + 300000,
      );
    const throttled = await POST(
      request("auth/register", input),
      context("auth/register"),
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("retry-after")).toBe("300");
  });
});
