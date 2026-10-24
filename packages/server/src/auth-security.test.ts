import { afterEach, describe, expect, it, vi } from "vitest";
import { randomBytes, scryptSync } from "node:crypto";
import { LocalRepository } from "./index";
import { CollaborationRepository, CollaborationError } from "./collaboration";
import { PasswordService, PasswordCapacityError } from "./auth-password";
import { testDatabase, cleanTestDatabases } from "./test-database";
const repos: LocalRepository[] = [];
const credentials = {
  email: "auth-owner@example.test",
  name: "Auth QA",
  password: "a private QA passphrase 2026",
};
afterEach(async () => {
  vi.useRealTimers();
  for (const repo of repos.splice(0)) await repo.db.close();
  await cleanTestDatabases();
});
async function setup() {
  const repository = new LocalRepository(await testDatabase(), randomBytes(32));
  repos.push(repository);
  return new CollaborationRepository(repository);
}
describe("account security", () => {
  it("stores versioned salted hashes and only digests of revocable expiring tokens", async () => {
    const repo = await setup(),
      created = await repo.register(credentials);
    const account = await repo.db.prepare("SELECT * FROM accounts").get();
    expect(account.password).toMatch(/^scrypt-v2:[a-f0-9]{128}$/);
    expect(account.salt).toMatch(/^[a-f0-9]{32}$/);
    const rows = await repo.db.prepare("SELECT * FROM account_sessions").all();
    expect(rows[0].expires_at - Date.now()).toBeGreaterThan(6 * 86400000);
    expect(JSON.stringify([account, rows])).not.toContain(credentials.password);
    expect(JSON.stringify(rows)).not.toContain(created.token);
    expect(JSON.stringify(account)).not.toContain(credentials.email);
    expect(await repo.session("wrong")).toBeNull();
    expect(await repo.session(created.token)).toMatchObject({
      id: created.user.id,
    });
    await repo.logout(created.token);
    expect(await repo.session(created.token)).toBeNull();
  });
  it("keeps legacy passwords valid and upgrades the hash only after a correct login", async () => {
    const repo = await setup(),
      created = await repo.register(credentials),
      oldPassword = "old-pass-123";
    const { salt } = await repo.db
      .prepare("SELECT salt FROM accounts WHERE id=?")
      .get(created.user.id);
    const oldHash = scryptSync(oldPassword, salt, 64, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    }).toString("hex");
    await repo.db
      .prepare("UPDATE accounts SET password=? WHERE id=?")
      .run(oldHash, created.user.id);
    await expect(
      repo.login({ ...credentials, password: "incorrect" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      (await repo.db.prepare("SELECT password FROM accounts").get()).password,
    ).toBe(oldHash);
    const logged = await repo.login({
      email: credentials.email.toUpperCase(),
      password: oldPassword,
    });
    expect(logged.user.id).toBe(created.user.id);
    expect(
      (await repo.db.prepare("SELECT password FROM accounts").get()).password,
    ).toMatch(/^scrypt-v2:/);
  });
  it("rejects a new short password but does not truncate long Unicode passphrases", async () => {
    const repo = await setup();
    await expect(
      repo.register({ ...credentials, password: "twelve-chars" }),
    ).rejects.toThrow();
    for (const password of ["123456789012345", "a".repeat(20), "😀".repeat(8)])
      await expect(
        repo.register({ ...credentials, password }),
      ).rejects.toThrow();
    const password = "безопасная длинная фраза 😀".repeat(4),
      created = await repo.register({ ...credentials, password });
    expect((await repo.login({ ...credentials, password })).user.id).toBe(
      created.user.id,
    );
    await expect(
      repo.login({ ...credentials, password: password.slice(0, -1) }),
    ).rejects.toMatchObject({ status: 401 });
  });
  it("returns the same public failure for unknown users and incorrect passwords", async () => {
    const repo = await setup();
    await repo.register(credentials);
    const errors = await Promise.all(
      [credentials.email, "missing@example.test"].map(async (email) => {
        try {
          await repo.login({ email, password: "wrong" });
          throw Error("Unexpected login");
        } catch (error) {
          expect(error).toBeInstanceOf(CollaborationError);
          return {
            status: (error as CollaborationError).status,
            message: (error as Error).message,
          };
        }
      }),
    );
    expect(errors[0]).toEqual(errors[1]);
    expect(errors[0].status).toBe(401);
  });
  it("replaces the current browser session while preserving another device and failed-login sessions", async () => {
    const repo = await setup(),
      created = await repo.register(credentials),
      other = await repo.login(credentials, "other-device");
    await expect(
      repo.login(
        { ...credentials, password: "wrong" },
        "browser",
        created.token,
      ),
    ).rejects.toThrow();
    expect(await repo.session(created.token)).not.toBeNull();
    const logged = await repo.login(credentials, "browser", created.token);
    expect(logged.token).not.toBe(created.token);
    expect(await repo.session(created.token)).toBeNull();
    expect(await repo.session(other.token)).not.toBeNull();
    expect(await repo.session(logged.token)).not.toBeNull();
  });
  it("limits guessing, expires the lock, and rejects concurrent duplicate registration", async () => {
    const repo = await setup();
    await repo.register(credentials);
    for (let i = 0; i < 8; i++)
      await expect(
        repo.login({ ...credentials, password: "wrong" }),
      ).rejects.toMatchObject({ status: 401 });
    await expect(repo.login(credentials)).rejects.toMatchObject({
      status: 429,
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 300001);
    expect((await repo.login(credentials)).user.email).toBe(credentials.email);
    const results = await Promise.allSettled([
      repo.register({ ...credentials, email: "race@example.test" }),
      repo.register({ ...credentials, email: "RACE@example.test" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { status: 409 },
    });
  }, 20000);
  it("cannot lock other sources globally or grow email buckets after a source is throttled", async () => {
    const repo = await setup();
    await repo.register(credentials);
    for (const [key, n] of [
      ["login-source:attacker", 100],
      ["login-global", 100],
      ["register-source:attacker", 30],
    ] as const)
      await repo.db
        .prepare("INSERT INTO auth_attempts VALUES(?,?,?)")
        .run(repo.repository.privateLookup(key), n, Date.now() + 300000);
    const before = (
      await repo.db.prepare("SELECT COUNT(*) AS n FROM auth_attempts").get()
    ).n;
    for (let i = 0; i < 10; i++)
      await expect(
        repo.login(
          { email: `fake${i}@example.test`, password: "wrong" },
          "attacker",
        ),
      ).rejects.toMatchObject({ status: 429 });
    expect(
      (await repo.db.prepare("SELECT COUNT(*) AS n FROM auth_attempts").get())
        .n,
    ).toBe(before);
    expect((await repo.login(credentials, "real-user")).user.email).toBe(
      credentials.email,
    );
    await expect(
      repo.register({ ...credentials, email: "new@example.test" }, "attacker"),
    ).rejects.toMatchObject({ status: 429 });
    expect(
      (
        await repo.register(
          { ...credentials, email: "new@example.test" },
          "real-user",
        )
      ).user.email,
    ).toBe("new@example.test");
  });
  it("rejects expired sessions and purges expired tokens and counters on subsequent authentication", async () => {
    const repo = await setup(),
      created = await repo.register(credentials);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 8 * 86400000);
    expect(await repo.session(created.token)).toBeNull();
    const logged = await repo.login(credentials);
    expect(await repo.session(logged.token)).not.toBeNull();
    expect(
      await repo.db.prepare("SELECT COUNT(*) AS n FROM account_sessions").get(),
    ).toMatchObject({ n: 1 });
    expect(
      (
        await repo.db
          .prepare(
            "SELECT COUNT(*) AS n FROM auth_attempts WHERE expires_at<=?",
          )
          .get(Date.now())
      ).n,
    ).toBe(0);
  });
  it("bounds expensive hashing to two operations and releases slots on success or failure", async () => {
    const release: (() => void)[] = [];
    let entered = 0;
    const service = new PasswordService(async () => {
      entered++;
      await new Promise<void>((resolve) => release.push(resolve));
      return Buffer.alloc(64);
    });
    const requests = Array.from({ length: 10 }, (_, i) =>
      service.create(String(i)),
    );
    await expect(service.create("overflow")).rejects.toBeInstanceOf(
      PasswordCapacityError,
    );
    expect(entered).toBe(2);
    while (entered < 10) {
      release.splice(0).forEach((next) => next());
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    release.splice(0).forEach((next) => next());
    await Promise.all(requests);
    const c = service.create("C");
    release.splice(0).forEach((next) => next());
    await c;
    expect(entered).toBe(11);
    const failed = new PasswordService(async () => {
      throw Error("KDF unavailable");
    });
    for (let i = 0; i < 3; i++)
      await expect(failed.create("x")).rejects.toThrow("KDF unavailable");
  });
  it("expires queued hashing requests without occupying a permanent slot", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const release: (() => void)[] = [];
    const service = new PasswordService(async () => {
      await new Promise<void>((resolve) => release.push(resolve));
      return Buffer.alloc(64);
    });
    const active = [service.create("A"), service.create("B")],
      queued = service.create("C");
    const rejected = expect(queued).rejects.toBeInstanceOf(
      PasswordCapacityError,
    );
    await vi.advanceTimersByTimeAsync(5001);
    await rejected;
    release.splice(0).forEach((next) => next());
    await Promise.all(active);
    const next = service.create("D");
    release.splice(0).forEach((next) => next());
    await next;
  });
});
