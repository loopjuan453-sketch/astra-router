#!/usr/bin/env node
import { loadConfig } from "./config.mjs";
import { Ledger } from "./ledger.mjs";
import { Router } from "./router.mjs";
import { createServer } from "./server.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const configPath = flag("config", "config.json");
let config;
try {
  config = loadConfig(configPath);
} catch (err) {
  console.error(`astra-router: ${err.message}`);
  console.error("Copy config.example.json to config.json and fill in your provider keys.");
  process.exit(1);
}

const port = Number(flag("port", process.env.PORT || config.port));
const host = flag("host", process.env.HOST || config.host);
const ledger = new Ledger(flag("usage", process.env.ASTRA_ROUTER_USAGE || ".usage.json"), {
  resetHourUtc: config.resetHourUtc,
});
const router = new Router(config, ledger);
const server = createServer({ config, router });

server.listen(port, host, () => {
  const names = config.providers.map((p) => p.name).join(", ");
  console.log(`astra-router listening on http://${host}:${port}`);
  console.log(`model ${config.model} · providers: ${names}`);
  console.log(`dashboard: http://${host}:${port}/ · status: http://${host}:${port}/status`);
});
