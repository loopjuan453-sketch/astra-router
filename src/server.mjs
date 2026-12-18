import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { estimateTokens } from "./ledger.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dashboardFile = path.join(here, "..", "public", "index.html");

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

async function readJson(req, limit = 32 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("request body too large");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function messagesText(messages = []) {
  return messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
}

export function createServer({ config, router }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      const html = await readFile(dashboardFile).catch(() => "<h1>astra-router</h1>");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(html);
    }

    if (req.method === "GET" && url.pathname === "/health") return sendJson(res, 200, { ok: true });

    if (req.method === "GET" && (url.pathname === "/api/status" || url.pathname === "/status")) {
      return sendJson(res, 200, router.status());
    }

    if (req.method === "GET" && url.pathname === "/v1/models") {
      return sendJson(res, 200, {
        object: "list",
        data: [{ id: config.model, object: "model", owned_by: "astra-router" }],
      });
    }

    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      return handleChat(req, res, { config, router });
    }

    sendJson(res, 404, { error: { message: "not found", type: "invalid_request_error" } });
  });
}

async function handleChat(req, res, { config, router }) {
  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    return sendJson(res, 400, { error: { message: String(err.message || err), type: "invalid_request_error" } });
  }

  const candidates = router.candidates();
  if (!candidates.length) {
    return sendJson(res, 429, {
      error: {
        message: "all providers are exhausted or cooling down; see /status",
        type: "insufficient_quota",
      },
    });
  }

  const inputTokens = estimateTokens(messagesText(body.messages));
  const errors = [];

  for (const provider of candidates) {
    const payload = { ...body, model: provider.model };
    if (body.stream) payload.stream = true;

    let upstream;
    try {
      upstream = await fetch(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${provider.apiKey}`,
          ...provider.headers,
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      router.markFailure(provider);
      errors.push({ provider: provider.name, error: String(err.message || err) });
      continue;
    }

    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "");
      router.markFailure(provider);
      errors.push({ provider: provider.name, status: upstream.status, error: text.slice(0, 300) });
      continue;
    }

    router.markSuccess(provider);
    res.setHeader("x-astra-provider", provider.name);

    if (!body.stream) {
      const text = await upstream.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        router.markFailure(provider);
        errors.push({ provider: provider.name, error: "upstream returned invalid JSON" });
        continue;
      }
      const usage = parsed.usage || {};
      const outTokens = usage.completion_tokens ?? estimateTokens(JSON.stringify(parsed.choices?.[0]?.message?.content || ""));
      router.record(provider, {
        requests: 1,
        tokens: (usage.prompt_tokens ?? inputTokens) + outTokens,
      });
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      return res.end(text);
    }

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });

    let outputChars = 0;
    let reported = null;
    const decoder = new TextDecoder();
    let buffer = "";

    if (!upstream.body) {
      res.end();
      router.record(provider, { requests: 1, tokens: inputTokens });
      return;
    }

    try {
      for await (const chunk of upstream.body) {
        res.write(chunk);
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const json = JSON.parse(data);
            const piece = json.choices?.[0]?.delta?.content;
            if (piece) outputChars += piece.length;
            if (json.usage) reported = json.usage;
          } catch {
            /* keep-alive or vendor noise */
          }
        }
      }
    } finally {
      const tokens = reported
        ? (reported.prompt_tokens || 0) + (reported.completion_tokens || 0)
        : inputTokens + Math.ceil(outputChars / 4);
      router.record(provider, { requests: 1, tokens });
      res.end();
    }
    return;
  }

  sendJson(res, 502, {
    error: { message: "every provider failed", type: "upstream_error" },
    attempts: errors,
  });
}
