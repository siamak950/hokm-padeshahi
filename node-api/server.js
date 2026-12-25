import http from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT || 3000);
const UPSTREAM = process.env.HOKM_SUPABASE_FUNCTION_URL ||
  "https://cfycepzmzvhytplqrnkn.supabase.co/functions/v1/hokm-api";
const ALLOWED = new Set(["GET", "POST", "OPTIONS"]);
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "authorization,apikey,content-type,x-game-signature",
  "cache-control": "no-store"
};

function send(res, status, data) {
  res.writeHead(status, { ...cors, "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const requestId = randomUUID();
  const url = new URL(req.url || "/", "http://localhost");

  if (req.method === "OPTIONS") {
    res.writeHead(204, cors);
    return res.end();
  }
  if (!ALLOWED.has(req.method || "")) return send(res, 405, { error: "method_not_allowed" });
  if (url.pathname === "/health" || url.pathname === "/") {
    return send(res, 200, { ok: true, service: "hokm-padeshahi-node-api", runtime: process.version });
  }
  if (!url.pathname.startsWith("/api/") && url.pathname !== "/ping") {
    return send(res, 404, { error: "not_found" });
  }

  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024 * 1024) return send(res, 413, { error: "payload_too_large" });
      chunks.push(chunk);
    }
    const target = new URL(url.pathname.replace(/^\/+/, "") + url.search, UPSTREAM.replace(/\/$/, "") + "/");
    const headers = new Headers();
    for (const name of ["authorization", "apikey", "content-type", "x-game-signature"]) {
      const value = req.headers[name];
      if (value) headers.set(name, Array.isArray(value) ? value.join(",") : value);
    }
    headers.set("x-request-id", requestId);
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
      signal: AbortSignal.timeout(15000)
    });
    const body = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      ...cors,
      "content-type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "x-request-id": requestId
    });
    res.end(body);
  } catch (error) {
    console.error({ requestId, error: String(error) });
    if (!res.headersSent) send(res, 502, { error: "upstream_unavailable", requestId });
    else res.destroy();
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Hokm Padeshahi Node API listening on ${PORT}`);
});
