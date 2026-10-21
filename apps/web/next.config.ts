import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  transpilePackages: ["@killer-sb/domain", "@killer-sb/server"],
  devIndicators: false,
  turbopack: { root: path.resolve(process.cwd(), "../..") },
};

export default nextConfig;
