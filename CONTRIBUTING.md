# Contributing

Thanks for taking a look. This project is small on purpose — a router, a ledger, a dashboard — so most changes land in one of three files: `src/router.mjs` (selection and failover), `src/ledger.mjs` (daily counters), `src/server.mjs` (HTTP surface).

## Before you open a PR

```bash
npm test
```

The suite starts fake upstreams on ephemeral ports and asserts failover, quota skipping, streaming passthrough and the all-exhausted path. It needs no network access and no API keys. If you add a provider behaviour, add the test that proves it.

## Guidelines

- Keep the public surface OpenAI-compatible: clients should never need to know this router exists.
- Nothing in the request path may block on disk. The ledger writes are synchronous and small — keep them that way.
- Do not add a dependency unless the standard library genuinely cannot do the job.
- One behaviour change per PR, with the reason in the description.

## Reporting a bug

Include your Node version, the provider names involved (never the keys), and the output of `GET /status`. The `attempts` array from a `502` is the most useful thing you can paste.
