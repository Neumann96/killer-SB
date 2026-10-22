import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
process.chdir(fileURLToPath(root));
mkdirSync("dist", { recursive: true });
for (const [entry, output] of [
  ["apps/worker/src/main.ts", "worker"],
  ["scripts/migrate-sqlite.mts", "migrate-sqlite"],
]) {
  await build({
    entryPoints: [entry],
    outfile: `dist/${output}.mjs`,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["pg-native"],
    banner: {
      js: "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);",
    },
  });
}
if (existsSync("apps/web/public"))
  cpSync("apps/web/public", "apps/web/.next/standalone/apps/web/public", {
    recursive: true,
  });
cpSync(
  "apps/web/.next/static",
  "apps/web/.next/standalone/apps/web/.next/static",
  { recursive: true },
);
writeFileSync(
  "dist/release.json",
  JSON.stringify({ commit: process.env.GITHUB_SHA ?? "local" }),
);
