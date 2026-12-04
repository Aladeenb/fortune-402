import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { ConfigError, loadConfig } from "./config";

let config;
try {
  config = loadConfig();
} catch (err) {
  // ConfigError messages name the variable, never its value.
  console.error(`signer: ${err instanceof ConfigError ? err.message : "configuration failed"}`);
  process.exit(1);
}

const networks = Object.keys(config.networks).join(", ") || "none";
serve({ fetch: createApp(config).fetch, hostname: config.host, port: config.port }, () => {
  console.log(`signer: listening on ${config.host}:${config.port}; networks: ${networks}${config.disabled ? "; SIGNING DISABLED" : ""}`);
});
