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

test("20 clients across five rooms never overlap within a room", async () => {
  const scheduler = createMessageScheduler();
  const roomTails = Array.from({ length: 5 }, () => Promise.resolve());
  const roomActive = Array(5).fill(0);
  const roomMax = Array(5).fill(0);
  let totalActive = 0, globalMax = 0, completed = 0;
  const clients = Array.from({ length: 20 }, (_, i) => ({ room: Math.floor(i / 4) }));
  const runRoomSerial = (room, task) => {
    const prior = roomTails[room];
    const current = prior.catch(() => {}).then(task);
    roomTails[room] = current.catch(() => {});
    return current;
  };
  const jobs = clients.flatMap(client =>
    Array.from({ length: 3 }, (_, n) =>
      scheduler.runMessage(client, () => runRoomSerial(client.room, async () => {
        roomActive[client.room]++;
        roomMax[client.room] = Math.max(roomMax[client.room], roomActive[client.room]);
        totalActive++;
        globalMax = Math.max(globalMax, totalActive);
        await new Promise(resolve => setImmediate(resolve));
        completed++;
        totalActive--;
        roomActive[client.room]--;
      }))
    )
  );
  await Promise.all(jobs);
  assert.equal(completed, 60);
  assert.ok(globalMax >= 5, `expected parallel room processing, saw ${globalMax}`);
  assert.deepEqual(roomMax, [1, 1, 1, 1, 1]);
});
