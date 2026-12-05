import type { NextConfig } from "next";

const config: NextConfig = {
  // The workspace packages ship TypeScript source, so Next compiles them.
  transpilePackages: ["@fortune402/shared", "@fortune402/books", "@fortune402/indexer"],
  // The indexer can also run on embedded PGlite; the hosted site never loads it.
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
  reactStrictMode: true,
};

export default config;
