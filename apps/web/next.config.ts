import type { NextConfig } from "next";
import path from "node:path";
import { existsSync } from "node:fs";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
if (existsSync(path.join(repositoryRoot, ".env.local"))) process.loadEnvFile(path.join(repositoryRoot, ".env.local"));

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: repositoryRoot,
  distDir: process.env.FLOWBOT_QA === "1" ? ".next-qa" : ".next",
  transpilePackages: ["@killer-sb/domain", "@killer-sb/server"],
  devIndicators: false,
  turbopack: { root: path.resolve(process.cwd(), "../..") },
};

export default nextConfig;
