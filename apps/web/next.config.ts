import type { NextConfig } from "next";

const config: NextConfig = {
  // The shared package ships TypeScript source, so Next compiles it.
  transpilePackages: ["@fortune402/shared"],
  reactStrictMode: true,
};

export default config;
