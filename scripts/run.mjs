import { spawn } from "node:child_process";
import path from "node:path";
const root = process.cwd();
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
