import test from "node:test";
import assert from "node:assert/strict";
import { createMessageScheduler } from "./message-scheduler.js";

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test("different clients run concurrently while each client keeps message order", async () => {
  const scheduler = createMessageScheduler();
  const a = {}, b = {}, gate = deferred(), events = [];
  const first = scheduler.runMessage(a, async () => {
    events.push("a1-start");
    await gate.promise;
    events.push("a1-end");
  });
  const second = scheduler.runMessage(a, async () => events.push("a2"));
  const other = scheduler.runMessage(b, async () => events.push("b1"));
  await other;
  assert.deepEqual(events, ["a1-start", "b1"]);
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["a1-start", "b1", "a1-end", "a2"]);
});

test("recovery waits for active messages and blocks later messages", async () => {
  const scheduler = createMessageScheduler();
  const client = {}, gate = deferred(), events = [];
  const active = scheduler.runMessage(client, async () => {
    events.push("message-start");
    await gate.promise;
    events.push("message-end");
  });
  const recovery = scheduler.runExclusive(async () => events.push("recovery"));
  const later = scheduler.runMessage({}, async () => events.push("later-message"));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ["message-start"]);
  gate.resolve();
  await Promise.all([active, recovery, later]);
  assert.deepEqual(events, ["message-start", "message-end", "recovery", "later-message"]);
});

test("a rejected message does not poison its client's next message", async () => {
  const scheduler = createMessageScheduler();
  const client = {}, events = [];
  await assert.rejects(scheduler.runMessage(client, async () => {
    events.push("failed");
    throw new Error("expected");
  }), /expected/);
  await scheduler.runMessage(client, async () => events.push("recovered"));
  assert.deepEqual(events, ["failed", "recovered"]);
});
