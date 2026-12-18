import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { parseConfig } from "../src/config.mjs";
import { Ledger } from "../src/ledger.mjs";
import { Router } from "../src/router.mjs";
import { createServer } from "../src/server.mjs";

function fakeUpstream(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const chatHandler = (label) => (req, res) => {
  if (req.url.endsWith("/chat/completions")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      if (!parsed.stream) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content: `hello from ${label}` } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `from ${label}` } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });
    return;
  }
  res.writeHead(404).end();
};

const failingHandler = (status) => (req, res) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "nope" }));
};

async function boot(providers, { ledger = new Ledger(null) } = {}) {
  const config = parseConfig({ model: "gpt-6.3-astra", providers });
  const router = new Router(config, ledger);
  const server = createServer({ config, router });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, server, router, ledger };
}

test("fails over to the next provider when one errors", async () => {
  const bad = await fakeUpstream(failingHandler(429));
  const good = await fakeUpstream(chatHandler("good"));
  const { base, server, router } = await boot([
    { name: "bad", baseUrl: `http://127.0.0.1:${bad.port}/v1` },
    { name: "good", baseUrl: `http://127.0.0.1:${good.port}/v1` },
  ]);

  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
  });
  const body = await res.json();

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-astra-provider"), "good");
  assert.match(body.choices[0].message.content, /good/);

  const status = router.status();
  assert.equal(status.providers[0].cooling, true);
  assert.equal(status.providers[1].used.requests, 1);

  server.close(); bad.server.close(); good.server.close(); server.closeAllConnections?.();
});

test("skips providers whose daily request quota is spent", async () => {
  const first = await fakeUpstream(chatHandler("first"));
  const second = await fakeUpstream(chatHandler("second"));
  const ledger = new Ledger(null);
  const { base, server, router } = await boot([
    { name: "first", baseUrl: `http://127.0.0.1:${first.port}/v1`, daily: { requests: 1 } },
    { name: "second", baseUrl: `http://127.0.0.1:${second.port}/v1` },
  ], { ledger });

  const call = () => fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
  });

  const one = await call();
  const two = await call();
  assert.equal(one.headers.get("x-astra-provider"), "first");
  assert.equal(two.headers.get("x-astra-provider"), "second");
  assert.equal(router.status().providers[0].exhausted, true);

  server.close(); first.server.close(); second.server.close(); server.closeAllConnections?.();
});

test("streams upstream chunks through", async () => {
  const up = await fakeUpstream(chatHandler("streamer"));
  const { base, server } = await boot([{ name: "up", baseUrl: `http://127.0.0.1:${up.port}/v1` }]);

  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ stream: true, messages: [{ role: "user", content: "hi" }] }),
  });
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.match(text, /from streamer/);

  server.close(); up.server.close(); server.closeAllConnections?.();
});

test("returns 429 when every provider is exhausted", async () => {
  const up = await fakeUpstream(chatHandler("x"));
  const { base, server } = await boot([
    { name: "only", baseUrl: `http://127.0.0.1:${up.port}/v1`, daily: { requests: 0 } },
  ]);

  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(res.status, 429);

  server.close(); up.server.close(); server.closeAllConnections?.();
});

test("least-used strategy spreads load across providers", async () => {
  const a = await fakeUpstream(chatHandler("a"));
  const b = await fakeUpstream(chatHandler("b"));
  const config = parseConfig({
    strategy: "least-used",
    providers: [
      { name: "a", baseUrl: `http://127.0.0.1:${a.port}/v1` },
      { name: "b", baseUrl: `http://127.0.0.1:${b.port}/v1` },
    ],
  });
  const server = createServer({ config, router: new Router(config, new Ledger(null)) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = () => fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
  });

  const first = await call();
  const second = await call();
  assert.equal(first.headers.get("x-astra-provider"), "a");
  assert.equal(second.headers.get("x-astra-provider"), "b");

  server.close(); a.server.close(); b.server.close(); server.closeAllConnections?.();
});

test("rejects an unknown strategy", () => {
  assert.throws(() => parseConfig({ strategy: "random", providers: [{ name: "x", baseUrl: "http://x" }] }));
});
