import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, copyFileSync } from "node:fs";
import path from "node:path";

const home =
  process.env.FLOWBOT_HOME ?? path.join(process.env.LOCALAPPDATA, "flowbot");
const destination = path.resolve(
  process.argv[2] ?? `work/sqlite-backup-${Date.now()}`,
);
mkdirSync(destination, { recursive: true, mode: 0o700 });
const source = new DatabaseSync(path.join(home, "data/flowbot.sqlite"), {
  readOnly: true,
});
try {
  await backup(source, path.join(destination, "flowbot.sqlite"));
} finally {
  source.close();
}
copyFileSync(
  path.join(home, "keys/local-v1.key"),
  path.join(destination, "local-v1.key"),
);
console.log("Consistent SQLite snapshot and matching encryption key saved.");
