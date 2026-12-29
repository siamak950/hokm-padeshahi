import test from "node:test";
import assert from "node:assert/strict";
import { makeEngine } from "../backend/game-room.js";

const wait = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

function fakeClient(id, name) {
  const messages = [];
  const client = {
    id: null,
    user: { id, display_name: name, balance: 1000, level: 1 },
    token: "synthetic-session",
    authCheckedAt: Date.now(),
    name,
    messages,
    sock: {
      destroyed: false,
      destroy() { this.destroyed = true; },
      deliver(raw) { messages.push(JSON.parse(raw)); }
    },
    deliver(raw) { messages.push(JSON.parse(raw)); }
  };
  return client;
}

test("synthetic players create, join, disconnect and reclaim the same room seats", async () => {
  const previousFetch = globalThis.fetch;
  const memberships = new Map();
  const storageCalls = [];
  const storage = {
    async ensureRoom(...args) { storageCalls.push(["ensureRoom", ...args]); return { ok: true }; },
    async roomJoin(code, userId, role, requestedSeat) {
      storageCalls.push(["roomJoin", code, userId, role, requestedSeat]);
      if (role !== "player") return { ok: true };
      if (memberships.has(userId)) return { seat: memberships.get(userId) };
      const occupied = new Set(memberships.values());
      const seat = [0, 1, 2, 3].find(value => !occupied.has(value));
      memberships.set(userId, seat);
      return { seat };
    },
    async roomLeave(code, userId) { storageCalls.push(["roomLeave", code, userId]); },
    async put(key) { storageCalls.push(["put", key]); }
  };
  const engine = makeEngine(
    { HOKM_INTERNAL_KEY: "synthetic-test-key-".padEnd(40, "x") },
    storage,
    { accounts: {}, saved: {}, tables: [] }
  );
  globalThis.fetch = async url => {
    if (String(url).includes("/internal/room-chest")) {
      return new Response(JSON.stringify({ ok: true, balance: 0 }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
    throw new Error("Unexpected network request in isolated room test: " + url);
  };

  const p1 = fakeClient("qa-player-001", "QA Player One");
  const p2 = fakeClient("qa-player-002", "QA Player Two");
  let reconnected;
  try {
    await engine.handle(p1, { t: "hello" });
    await engine.processMessage(p1, {
      t: "join", create: true,
      options: { fee: 50, win: 1, chat: true, private: false }
    });
    await wait();
    const ownerLobby = p1.messages.findLast(message => message.t === "lobby");
    assert.ok(ownerLobby, "first synthetic player must receive a room lobby");
    const roomCode = ownerLobby.code;
    assert.match(roomCode, /^[A-F0-9]{6}$/);

    await engine.handle(p2, { t: "hello" });
    await engine.processMessage(p2, { t: "join", code: roomCode });
    await wait();
    const secondLobby = p2.messages.findLast(message => message.t === "lobby");
    assert.ok(secondLobby, "second synthetic player must receive the room lobby");
    const originalSeat = secondLobby.seats.findIndex(seat => seat?.you);
    assert.ok(originalSeat >= 0, "second player must receive a distinct seat");
    assert.equal(secondLobby.users.filter(user => !user.spectator).length, 2);
    assert.equal(storageCalls.filter(call => call[0] === "roomJoin").length, 2);

    engine.close(p2);
    reconnected = fakeClient("qa-player-002", "QA Player Two");
    await engine.handle(reconnected, { t: "hello" });
    await wait();
    const restoredLobby = reconnected.messages.findLast(message => message.t === "lobby");
    assert.ok(restoredLobby, "reconnected player must receive the restored lobby");
    assert.equal(
      restoredLobby.seats.findIndex(seat => seat?.you),
      originalSeat,
      "reconnected player must reclaim exactly the same seat"
    );
    assert.equal(restoredLobby.me.seated, true);
    assert.equal(storageCalls.filter(call => call[0] === "roomJoin").length, 2,
      "reconnect must restore the in-memory seat without creating a second membership");
  } finally {
    engine.close(p1);
    if (reconnected) engine.close(reconnected);
    await engine.flush();
    globalThis.fetch = previousFetch;
  }
});
