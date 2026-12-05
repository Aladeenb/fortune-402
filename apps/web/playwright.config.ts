import { defineConfig } from "@playwright/test";

// Browser scripts for the website. Not part of `pnpm test`: they need a running site.
// BASE_URL picks the site; the default is a local `pnpm dev`.
export default defineConfig({
  testDir: "e2e",
  timeout: 300_000,
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    video: process.env.RECORD ? { mode: "on", size: { width: 1280, height: 800 } } : "off",
  },
});
