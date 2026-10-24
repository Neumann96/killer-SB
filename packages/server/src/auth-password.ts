import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// OWASP's 32 MiB scrypt profile. Only named, fixed profiles can be verified.
const prefix = "scrypt-v2:";
type Derive = (password: string, salt: string, p: number) => Promise<Buffer>;
const derive: Derive = (password, salt, p) =>
  new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p, maxmem: 64 * 1024 * 1024 },
      (error, result) => (error ? reject(error) : resolve(result)),
    );
  });
export class PasswordCapacityError extends Error {}
export class PasswordService {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(private readonly compute: Derive = derive) {}
  private async bounded<T>(action: () => Promise<T>): Promise<T> {
    if (this.active >= 2) {
      if (this.waiting.length >= 8) throw new PasswordCapacityError();
      await new Promise<void>((resolve, reject) => {
        const enter = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          this.waiting = this.waiting.filter((next) => next !== enter);
          reject(new PasswordCapacityError());
        }, 5000);
        this.waiting.push(enter);
      });
    } else this.active++;
    try {
      return await action();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
  async create(password: string, salt = randomBytes(16).toString("hex")) {
    return this.bounded(async () => ({
      salt,
      password:
        prefix + (await this.compute(password, salt, 3)).toString("hex"),
    }));
  }
  async verify(password: string, stored?: { salt: string; password: string }) {
    return this.bounded(async () => {
      const legacy = Boolean(
        stored && /^[a-f0-9]{128}$/i.test(stored.password),
      );
      const modern = Boolean(
        stored && /^scrypt-v2:[a-f0-9]{128}$/i.test(stored.password),
      );
      const known = Boolean(
        (legacy || modern) && stored && /^[a-f0-9]{32}$/i.test(stored.salt),
      );
      const salt = known ? stored!.salt : "00000000000000000000000000000000";
      // Run the same two bounded profiles for missing, legacy and current users.
      // A correct legacy login reuses the current result for an atomic upgrade.
      const oldHash = await this.compute(password, salt, 1);
      const currentHash = await this.compute(password, salt, 3);
      const expected = known
        ? Buffer.from(
            legacy ? stored!.password : stored!.password.slice(prefix.length),
            "hex",
          )
        : Buffer.alloc(64);
      const valid =
        timingSafeEqual(legacy ? oldHash : currentHash, expected) && known;
      return {
        valid,
        upgrade: valid && legacy ? prefix + currentHash.toString("hex") : null,
      };
    });
  }
}
const key = Symbol.for("flowbot.auth.password-service.v2");
const shared = globalThis as typeof globalThis & { [key]?: PasswordService };
export const passwords = (shared[key] ??= new PasswordService());
export { minimumPasswordLength } from "@killer-sb/domain/password-policy";
export const validSessionToken = (token: unknown): token is string =>
  typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
