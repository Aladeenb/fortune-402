import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { ConfigError, loadConfig } from "./config";
import { HttpMirror, SdkLedger } from "./hedera";
import { JsonFileStore, StateError } from "./store";

let config;
let store;
try {
  config = loadConfig();
  store = new JsonFileStore(config.stateDir);
} catch (err) {
  // ConfigError and StateError messages name the variable or file, never a key value.
  const known = err instanceof ConfigError || err instanceof StateError;
  console.error(`signer: ${known ? err.message : "configuration failed"}`);
  process.exit(1);
}

const app = createApp(config, {
  store,
  ledger: new SdkLedger(config.networks, config.maxFeeTinybar),
  mirror: new HttpMirror(),
});

const networks = Object.keys(config.networks).join(", ") || "none";
serve({ fetch: app.fetch, hostname: config.host, port: config.port }, () => {
  console.log(`signer: listening on ${config.host}:${config.port}; networks: ${networks}${config.disabled ? "; SIGNING DISABLED" : ""}`);
});
