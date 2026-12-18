import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";

const EMPTY = { day: "", providers: {} };

export function dayKey(date, resetHourUtc = 0) {
  const d = new Date(date.getTime() - resetHourUtc * 3600_000);
  return d.toISOString().slice(0, 10);
}

export class Ledger {
  constructor(file, { resetHourUtc = 0 } = {}) {
    this.file = file;
    this.resetHourUtc = resetHourUtc;
    this.state = this.load();
  }

  load() {
    if (!this.file || !existsSync(this.file)) return { ...EMPTY };
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8"));
      return { ...EMPTY, ...parsed, providers: parsed.providers || {} };
    } catch {
      return { ...EMPTY };
    }
  }

  roll(now = new Date()) {
    const today = dayKey(now, this.resetHourUtc);
    if (this.state.day !== today) {
      this.state = { day: today, providers: {} };
    }
    return today;
  }

  entry(name, now = new Date()) {
    this.roll(now);
    if (!this.state.providers[name]) this.state.providers[name] = { requests: 0, tokens: 0 };
    return this.state.providers[name];
  }

  used(name, now = new Date()) {
    const entry = this.entry(name, now);
    return { requests: entry.requests, tokens: entry.tokens };
  }

  record(name, { requests = 0, tokens = 0 } = {}, now = new Date()) {
    const entry = this.entry(name, now);
    entry.requests += requests;
    entry.tokens += tokens;
    this.persist();
    return { ...entry };
  }

  remaining(provider, now = new Date()) {
    const { requests, tokens } = this.used(provider.name, now);
    return {
      requests: provider.daily.requests - requests,
      tokens: provider.daily.tokens - tokens,
      exhausted: requests >= provider.daily.requests || tokens >= provider.daily.tokens,
    };
  }

  persist() {
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    renameSync(tmp, this.file);
  }
}

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}
