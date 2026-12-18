# astra-router

One local endpoint for **GPT-6.3 Astra**, backed by as many providers as you have keys for — with per-provider daily quotas, automatic failover, and a status dashboard.

```bash
npm start          # → http://127.0.0.1:8790/v1
```

Point any OpenAI-compatible client (Codex CLI, Cline, Roo Code, Cherry Studio, the OpenAI SDK) at the router. It picks a provider that still has quota, forwards the request, and moves on to the next one when a provider answers `429`, `5xx`, or doesn't answer at all.

## Why

Astra is the most expensive model OpenAI ships ($8/M input, $40/M output). Access is scattered across trial credits, free lanes, promo windows, and paid keys — each with its own rate limit, its own reset time, and its own way of failing. Wiring that by hand means you're reconfiguring clients all day and discovering exhaustion only when a request dies.

`astra-router` keeps that mess in one place:

- **one base URL, one model id** for every client you use
- **local quota ledger** so a provider is skipped *before* it 429s, not after
- **failover on failure**, with a cooldown so a dead provider isn't retried on every request
- **streaming preserved**, including a mid-stream safe path (output tokens are counted from the delta stream)
- **a dashboard** at `/` showing what's left on each provider today

```mermaid
flowchart LR
  A[Client<br/>Codex CLI · Cline · SDK] -->|POST /v1/chat/completions| B(astra-router)
  B --> C{quota left?}
  C -- no --> D[next provider]
  C -- yes --> E[Provider 1<br/>free lane]
  E -- 429 / 5xx --> D
  E -- 200 --> F[stream back to client]
  D --> G[Provider 2<br/>paid key]
  G -- 200 --> F
  B -.-> H[(.usage.json<br/>daily ledger)]
  H -.-> I[dashboard /]
```

## Install

Requires Node.js 20 or newer.

```bash
git clone https://github.com/<you>/astra-router.git
cd astra-router
cp config.example.json config.json
```

Set your keys as environment variables (or inline them in `config.json` with `"apiKey"`):

```bash
export TOKENATOR_KEY=...
export APIKO_KEY=...
export OPENAI_API_KEY=...
npm start
```

Windows PowerShell:

```powershell
$env:TOKENATOR_KEY="..."; npm start
```

## Configure

`config.json`:

```json
{
  "port": 8790,
  "model": "gpt-6.3-astra",
  "resetHourUtc": 0,
  "cooldownMs": 60000,
  "providers": [
    {
      "name": "tokenator-free",
      "baseUrl": "https://api.tokenator.top/v1",
      "apiKeyEnv": "TOKENATOR_KEY",
      "model": "free-gpt-6.3-astra",
      "daily": { "requests": 40, "tokens": 4000000 }
    },
    {
      "name": "openai-official",
      "baseUrl": "https://api.openai.com/v1",
      "apiKeyEnv": "OPENAI_API_KEY"
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `providers[].baseUrl` | OpenAI-compatible base URL (the router appends `/chat/completions`) |
| `providers[].model` | model id sent upstream; defaults to the top-level `model` |
| `providers[].apiKey` / `apiKeyEnv` | literal key, or the name of an env var holding it |
| `providers[].daily.requests` / `.tokens` | the provider's published daily cap; omit for no cap |
| `providers[].headers` | extra request headers, for providers that need them |
| `resetHourUtc` | hour (UTC) the daily counters roll over |
| `cooldownMs` | how long a failing provider is skipped |

Providers are tried **in the order they appear**. Put free lanes first and paid keys last and you get exactly the behaviour you'd expect: spend the free quota, then fall back.

Daily caps are yours to maintain — the router bills against the numbers you give it. Set them from each provider's published limits.

## Endpoints

| Method | Path | |
| --- | --- | --- |
| `POST` | `/v1/chat/completions` | streaming and non-streaming |
| `GET` | `/v1/models` | returns the configured model id |
| `GET` | `/status` or `/api/status` | JSON: quota used, remaining, cooldown state |
| `GET` | `/` | dashboard |
| `GET` | `/health` | liveness |

Every proxied response carries an `x-astra-provider` header naming the provider that served it.

## Usage ledger

Counters live in `.usage.json` (override with `--usage <file>` or `ASTRA_ROUTER_USAGE`), keyed by UTC day. Token counts come from the upstream `usage` block when the provider sends one, and are estimated from characters otherwise.

## Known limits

- Non-streaming requests that return invalid JSON mark the provider as failed and retry elsewhere; a partially valid streamed response cannot be resumed mid-flight.
- The ledger is per-machine and per-file: two routers pointed at the same keys will overspend the same quota.
- Provider limit values change without notice. This project reads what you configure, nothing else.

## Roadmap

- [ ] Windows service / launchd unit files
- [ ] per-provider reset times (not just one global hour)
- [ ] Prometheus metrics endpoint
- [ ] `npx astra-router init` setup wizard

## Contributing

Issues and pull requests are welcome. `npm test` runs the suite — it spins up fake upstreams and asserts failover, quota skipping, streaming passthrough, and the all-exhausted path. No network access needed.

## License

MIT
