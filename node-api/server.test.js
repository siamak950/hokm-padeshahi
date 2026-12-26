import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

test("Node API starts and answers its health check", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: new URL(".", import.meta.url),
    env: { ...process.env, PORT: String(port), SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SECRET_KEY: "test-only-not-a-real-secret" },
    stdio: "ignore"
  });
  try {
    let response;
    for (let i = 0; i < 40; i++) {
      if (child.exitCode !== null) throw new Error("API process exited before health check");
      try {
        response = await fetch(`http://127.0.0.1:${port}/health`);
        break;
      } catch {
        await new Promise(resolve => setTimeout(resolve, 125));
      }
    }
    assert.ok(response, "API did not become ready");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, "hokm-padeshahi-node-api");
    assert.match(body.runtime, /^v\d+\./);
    const routeCheck = await fetch(`http://127.0.0.1:${port}/route-parser-check`);
    assert.equal(routeCheck.status, 404);
  } finally {
    child.kill("SIGTERM");
  }
});
