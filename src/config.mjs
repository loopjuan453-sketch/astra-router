import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const DEFAULTS = {
  port: 8790,
  host: "127.0.0.1",
  resetHourUtc: 0,
  cooldownMs: 60_000,
  model: "gpt-6.3-astra",
  strategy: "priority",
  providers: [],
};

function resolveKey(provider) {
  if (provider.apiKey) return provider.apiKey;
  if (provider.apiKeyEnv) {
    const value = process.env[provider.apiKeyEnv];
    if (!value) throw new Error(`provider "${provider.name}": env var ${provider.apiKeyEnv} is empty`);
    return value;
  }
  return "";
}

export function parseConfig(raw) {
  if (!raw || typeof raw !== "object") throw new Error("config must be a JSON object");
  const config = { ...DEFAULTS, ...raw };

  if (!["priority", "least-used", "round-robin"].includes(config.strategy)) {
    throw new Error(`config.strategy must be priority, least-used or round-robin`);
  }

  if (!Array.isArray(config.providers) || config.providers.length === 0) {
    throw new Error("config.providers must be a non-empty array");
  }

  config.providers = config.providers.map((p, index) => {
    if (!p.name) throw new Error(`providers[${index}]: name is required`);
    if (!p.baseUrl) throw new Error(`providers[${p.name}]: baseUrl is required`);
    const daily = p.daily || {};
    return {
      name: p.name,
      baseUrl: String(p.baseUrl).replace(/\/+$/, ""),
      model: p.model || config.model,
      apiKey: resolveKey(p),
      daily: {
        requests: Number.isFinite(daily.requests) ? daily.requests : Infinity,
        tokens: Number.isFinite(daily.tokens) ? daily.tokens : Infinity,
      },
      headers: p.headers || {},
      note: p.note || "",
    };
  });

  return config;
}

export function loadConfig(file) {
  const full = path.resolve(file);
  if (!existsSync(full)) throw new Error(`config file not found: ${full}`);
  let raw;
  try {
    raw = JSON.parse(readFileSync(full, "utf8"));
  } catch (err) {
    throw new Error(`config file is not valid JSON: ${err.message}`);
  }
  return parseConfig(raw);
}
