# Changelog

## 0.1.0

First release.

- OpenAI-compatible `POST /v1/chat/completions`, streaming and non-streaming
- Provider order is the priority order; exhausted or cooling providers are skipped
- Local daily quota ledger on disk, rolling at a configurable UTC hour
- Failover on `429`, `5xx`, network errors and invalid JSON, with a cooldown per provider
- `x-astra-provider` response header naming the provider that served the request
- Dashboard at `/` and machine-readable status at `/status`
