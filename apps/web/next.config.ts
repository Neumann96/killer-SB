import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  distDir: process.env.FLOWBOT_QA === "1" ? ".next-qa" : ".next",
  transpilePackages: ["@killer-sb/domain", "@killer-sb/server"],
  devIndicators: false,
  turbopack: { root: path.resolve(process.cwd(), "../..") },
};

export default nextConfig;
