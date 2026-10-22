import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";
const root = process.cwd();
if (existsSync(path.join(root, ".env.local")))
  process.loadEnvFile(path.join(root, ".env.local"));
if (process.platform === "win32" && process.env.FLOWBOT_LOCAL_POSTGRES) {
  const executable = path.join(
    process.env.ProgramFiles,
    "PostgreSQL/17/bin/pg_ctl.exe",
  );
  const data = process.env.FLOWBOT_LOCAL_POSTGRES;
  const options = { windowsHide: true, stdio: "ignore", timeout: 25000 };
  if (spawnSync(executable, ["-D", data, "status"], options).status !== 0) {
    const started = spawnSync(
      executable,
      [
        "-D",
        data,
        "-l",
        path.join(data, "../postgres.log"),
        "-o",
        "-h 127.0.0.1 -p 55433 -c shared_buffers=32MB -c max_connections=40",
        "-w",
        "-t",
        "20",
        "start",
      ],
      options,
    );
    if (started.status !== 0)
      throw new Error("Local PostgreSQL did not start; see postgres.log");
  }
}
const web = spawn(
  process.execPath,
  [
    path.join(root, "apps/web/node_modules/next/dist/bin/next"),
    process.argv[2] === "production" ? "start" : "dev",
    "--hostname",
    "127.0.0.1",
  ],
  { cwd: path.join(root, "apps/web"), stdio: "inherit", windowsHide: true },
);
const worker = spawn(
  process.execPath,
  ["--import", "tsx", "apps/worker/src/main.ts"],
  { cwd: root, stdio: "inherit", windowsHide: true },
);
let closing = false;
function close(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of [web, worker]) {
    if (child.exitCode !== null || !child.pid) continue;
    if (process.platform === "win32")
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    else child.kill();
  }
  process.exitCode = code;
}
process.on("SIGINT", () => close());
process.on("SIGTERM", () => close());
web.on("exit", (code) => close(code ?? 0));
worker.on("exit", (code) => close(code ?? 0));
