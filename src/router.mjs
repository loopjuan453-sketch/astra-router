export class Router {
  constructor(config, ledger, { now = () => new Date() } = {}) {
    this.config = config;
    this.ledger = ledger;
    this.now = now;
    this.cooldowns = new Map();
  }

  #cooling(name) {
    const until = this.cooldowns.get(name);
    return until && until > this.now().getTime();
  }

  candidates() {
    return this.config.providers
      .map((provider, index) => ({ provider, index }))
      .filter(({ provider }) => {
        const remaining = this.ledger.remaining(provider, this.now());
        return !remaining.exhausted && !this.#cooling(provider.name);
      })
      .sort((a, b) => a.index - b.index)
      .map(({ provider }) => provider);
  }

  markFailure(provider) {
    this.cooldowns.set(provider.name, this.now().getTime() + this.config.cooldownMs);
  }

  markSuccess(provider) {
    this.cooldowns.delete(provider.name);
  }

  record(provider, usage) {
    this.ledger.record(provider.name, usage, this.now());
  }

  status() {
    const now = this.now();
    return {
      day: this.ledger.roll(now),
      model: this.config.model,
      providers: this.config.providers.map((provider) => {
        const used = this.ledger.used(provider.name, now);
        const remaining = this.ledger.remaining(provider, now);
        const cooldownUntil = this.cooldowns.get(provider.name) || 0;
        return {
          name: provider.name,
          model: provider.model,
          baseUrl: provider.baseUrl,
          note: provider.note,
          used,
          remaining: {
            requests: Number.isFinite(remaining.requests) ? remaining.requests : null,
            tokens: Number.isFinite(remaining.tokens) ? remaining.tokens : null,
          },
          exhausted: remaining.exhausted,
          cooling: cooldownUntil > now.getTime(),
          cooldownMsLeft: Math.max(0, cooldownUntil - now.getTime()),
        };
      }),
    };
  }
}
