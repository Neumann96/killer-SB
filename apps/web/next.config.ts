import type { NextConfig } from "next";
import path from "node:path";
import { existsSync } from "node:fs";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
if (existsSync(path.join(repositoryRoot, ".env.local")))
  process.loadEnvFile(path.join(repositoryRoot, ".env.local"));

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: repositoryRoot,
  distDir: process.env.FLOWBOT_QA === "1" ? ".next-qa" : ".next",
  transpilePackages: ["@killer-sb/domain", "@killer-sb/server"],
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'",
          },
          ...(process.env.NODE_ENV === "production" ||
          process.env.APP_URL?.startsWith("https://")
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
            : []),
        ],
      },
    ];
  },
  turbopack: { root: path.resolve(process.cwd(), "../..") },
};

export default nextConfig;
