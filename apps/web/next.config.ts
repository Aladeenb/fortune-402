import type { NextConfig } from "next";

const config: NextConfig = {
  // The workspace packages ship TypeScript source, so Next compiles them.
  transpilePackages: ["@fortune402/shared", "@fortune402/books"],
  serverExternalPackages: ["pg"],
  reactStrictMode: true,
};

export default config;
