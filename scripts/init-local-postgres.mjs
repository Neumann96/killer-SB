import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../packages/server/package.json", import.meta.url),
);
const { Pool } = require("pg");
const home = path.join(process.env.LOCALAPPDATA, "flowbot");
const data = path.join(home, "postgres17"),
  keys = path.join(home, "keys");
const bin = path.join(process.env.ProgramFiles, "PostgreSQL/17/bin");
const passwordFile = path.join(keys, "postgres-admin-password");
const runtimeFile = path.join(keys, "postgres-app-password");
mkdirSync(keys, { recursive: true });
if (existsSync(".env.local"))
  throw new Error(
    ".env.local already exists; refusing to overwrite configuration",
  );
const run = (name, args) => {
  const result = spawnSync(path.join(bin, `${name}.exe`), args, {
    encoding: "utf8",
    windowsHide: true,
    stdio: "ignore",
    timeout: 60000,
  });
  if (result.status !== 0)
    throw new Error(`${name} failed: ${result.stderr || result.stdout}`);
};
if (!existsSync(path.join(data, "PG_VERSION"))) {
  writeFileSync(passwordFile, randomBytes(32).toString("hex"), { mode: 0o600 });
  run("initdb", [
    "-D",
    data,
    "--username=flowbot_admin",
    `--pwfile=${passwordFile}`,
    "--auth=scram-sha-256",
    "--encoding=UTF8",
    "--locale=C",
  ]);
}
const status = spawnSync(path.join(bin, "pg_ctl.exe"), ["-D", data, "status"], {
  windowsHide: true,
});
if (status.status !== 0)
  run("pg_ctl", [
    "-D",
    data,
    "-l",
    path.join(home, "postgres.log"),
    "-o",
    "-h 127.0.0.1 -p 55433 -c shared_buffers=32MB -c max_connections=40",
    "-w",
    "start",
  ]);
const admin = new Pool({
  host: "127.0.0.1",
  port: 55433,
  user: "flowbot_admin",
  database: "postgres",
  password: readFileSync(passwordFile, "utf8").trim(),
  max: 1,
});
try {
  if (!existsSync(runtimeFile))
    writeFileSync(runtimeFile, randomBytes(32).toString("hex"), {
      mode: 0o600,
    });
  const password = readFileSync(runtimeFile, "utf8").trim();
  if (
    !(await admin.query("SELECT 1 FROM pg_roles WHERE rolname='flowbot'"))
      .rowCount
  )
    await admin.query(`CREATE ROLE flowbot LOGIN PASSWORD '${password}'`);
  for (const name of ["flowbot", "flowbot_test"])
    if (
      !(await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [name]))
        .rowCount
    )
      await admin.query(`CREATE DATABASE ${name} OWNER flowbot`);
  const url = `postgresql://flowbot:${password}@127.0.0.1:55433/flowbot`;
  writeFileSync(
    ".env.local",
    `DATABASE_URL=${url}\nFLOWBOT_TEST_DATABASE_URL=${url}_test\nFLOWBOT_HOME=${home}\nFLOWBOT_LOCAL_POSTGRES=${data}\nAPP_URL=http://127.0.0.1:3000\n`,
    { mode: 0o600 },
  );
  console.log(
    "Dedicated local PostgreSQL 17 initialized on 127.0.0.1:55433; credentials saved to ignored .env.local.",
  );
} finally {
  await admin.end();
}
