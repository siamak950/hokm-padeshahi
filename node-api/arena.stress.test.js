import test from "node:test";
import assert from "node:assert/strict";
import { makeEngine } from "../backend/game-room.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const suits = ["S", "H", "D", "C"];
const rankValue = card => ["2","3","4","5","6","7","8","9","10","J","Q","K","A"].indexOf(card.slice(0, -1));

function qaClient(id, name, style) {
  const messages = [];
  return {
    id: null,
    user: { id, display_name: name, balance: 1000, level: 10 },
    token: "synthetic-qa-session",
    authCheckedAt: Date.now(),
    name,
    style,
    messages,
    sock: { destroyed: false, destroy() { this.destroyed = true; } },
    deliver(raw) { messages.push(JSON.parse(raw)); }
  };
}

function latestState(client) {
  return client.messages.findLast(message => message.t === "state");
}

function chooseCard(state, style, sequence) {
  const hand = state.hand || [];
  const trick = state.trick || [];
  const leadSuit = trick.length ? trick[0].card.slice(-1) : null;
  const follow = leadSuit ? hand.filter(card => card.endsWith(leadSuit)) : [];
  const legal = follow.length ? follow : hand;
  assert.ok(legal.length, "active player must have at least one legal card");
  const sorted = [...legal].sort((a, b) => rankValue(a) - rankValue(b));
  if (style === "aggressive") return sorted[sorted.length - 1];
  if (style === "random") return legal[(sequence * 7 + 3) % legal.length];
  if (style === "trump-focused") {
    const trump = legal.filter(card => card.endsWith(state.trump));
    return trump.length ? trump[trump.length - 1] : sorted[0];
  }
  if (style === "delayed") return sorted[Math.floor(sorted.length / 2)];
  return sorted[0];
}

test("20 synthetic players exercise five concurrent Hokm rooms with varied behavior", { timeout: 60000 }, async () => {
  const originalFetch = globalThis.fetch;
  const memberships = new Map();
  const apiCalls = { fees: 0, payouts: 0, roomChest: 0 };
  const storage = {
    async ensureRoom() { return { ok: true }; },
    async roomJoin(code, userId, role, requestedSeat) {
      if (!memberships.has(code)) memberships.set(code, new Map());
      const room = memberships.get(code);
      if (role !== "player") return { ok: true };
      if (room.has(userId)) return { seat: room.get(userId) };
      assert.ok(Number.isInteger(requestedSeat) && requestedSeat >= 0 && requestedSeat < 4);
      assert.ok(![...room.values()].includes(requestedSeat), "two players cannot occupy one seat");
      room.set(userId, requestedSeat);
      return { seat: requestedSeat };
    },
    async roomLeave() {},
    async put() {}
  };
  const engine = makeEngine(
    {
      HOKM_INTERNAL_KEY: "synthetic-qa-key-".padEnd(40, "x"),
      HOKM_NODE_API_URL: "http://qa.invalid"
    },
    storage,
    { accounts: {}, saved: {}, tables: [] }
  );

  globalThis.fetch = async (url, init = {}) => {
    const path = String(url);
    const payload = init.body ? JSON.parse(init.body) : {};
    let data = { ok: true };
    if (path.includes("/internal/room-chest")) {
      apiCalls.roomChest++;
      data = { ok: true, balance: 0 };
    } else if (path.includes("/internal/reserve-fees")) {
      apiCalls.fees++;
      data = {
        ok: true,
        balances: Object.fromEntries((payload.events || []).map(event => [event.userId, 1000 + event.amount]))
      };
    } else if (path.includes("/internal/payout")) {
      apiCalls.payouts++;
      data = {
        ok: true,
        balances: Object.fromEntries((payload.events || []).map(event => [event.userId, 950 + event.amount]))
      };
    } else if (path.includes("/internal/match-record") || path.includes("/internal/refund") || path.includes("/internal/bot-ledger")) {
      data = { ok: true, balances: {} };
    } else {
      throw new Error("Unexpected network access from isolated QA test: " + path);
    }
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  const styles = ["cautious", "aggressive", "random", "trump-focused", "delayed"];
  const roomRules = [
    { fee: 50, win: 7, turn: 10, chat: true, hot: true, canEnd: true, canFold: true, sars: false, hakemKot: true, title: "اتاق ربات یک" },
    { fee: 100, win: 7, turn: 15, chat: false, hot: false, canEnd: true, canFold: false, sars: true, hakemKot: false, title: "اتاق ربات دو" },
    { fee: 200, win: 7, turn: 25, chat: true, hot: false, canEnd: false, canFold: true, sars: false, hakemKot: true, title: "اتاق ربات سه" },
    { fee: 500, win: 7, turn: 40, chat: true, hot: true, canEnd: false, canFold: false, sars: true, hakemKot: false, title: "اتاق ربات چهار" },
    { fee: 1000, win: 7, turn: 10, chat: false, hot: true, canEnd: true, canFold: true, sars: true, hakemKot: true, title: "اتاق ربات پنج" }
  ];
  const players = Array.from({ length: 20 }, (_, index) =>
    qaClient("qa-load-" + String(index + 1).padStart(2, "0"),
      index < 5 ? "ربات سازنده " + (index + 1) : "QA " + String(index + 1).padStart(2, "0"),
      styles[index % styles.length]));
  const rooms = [];
  const acted = new Set();
  const counters = { legalPlays: 0, invalidRejected: 0, reconnects: 0, chats: 0 };
  let reconnectedPlayer = false;
  const clientById = new Map(players.map(client => [client.user.id, client]));

  try {
    for (let roomIndex = 0; roomIndex < 5; roomIndex++) {
      const owner = players[roomIndex];
      const group = [owner, ...players.slice(5 + roomIndex * 3, 5 + roomIndex * 3 + 3)];
      await engine.handle(owner, { t: "hello" });
      await engine.handle(owner, {
        t: "join", create: true,
        options: { ...roomRules[roomIndex], private: false }
      });
      await wait(5);
      const lobby = owner.messages.findLast(message => message.t === "lobby");
      assert.ok(lobby?.code, "each room owner must receive a room code");
      assert.deepEqual(
        Object.fromEntries(["fee","win","turn","chat","hot","canEnd","canFold","sars","hakemKot"].map(key => [key, lobby.rules[key]])),
        Object.fromEntries(["fee","win","turn","chat","hot","canEnd","canFold","sars","hakemKot"].map(key => [key, roomRules[roomIndex][key]])),
        "each room creator bot must apply its own room rules"
      );
      rooms.push({ code: lobby.code, players: group, rules: roomRules[roomIndex], completed: false });
      for (const client of group.slice(1)) {
        await engine.handle(client, { t: "hello" });
        await engine.handle(client, { t: "join", code: lobby.code });
      }
      await wait(5);
      for (const client of group) {
        const joined = client.messages.findLast(message => message.t === "lobby");
        assert.ok(joined, "every synthetic player must join a room");
        assert.equal(joined.users.filter(user => !user.spectator).length, 4);
      }
    }

    // Exercise room chat without using any production account or message service.
    await engine.handle(players[0], { t: "chat", text: "QA room chat check" });
    await wait(5);
    assert.ok(players[5].messages.some(message => message.t === "chat" && message.text === "QA room chat check"),
      "chat-enabled room must deliver chat to its joined players");
    await engine.handle(players[1], { t: "chat", text: "QA disabled chat check" });
    await wait(5);
    assert.ok(!players[8].messages.some(message => message.t === "chat" && message.text === "QA disabled chat check"),
      "chat-disabled room must not broadcast chat");
    counters.chats++;

    // All four players in each room become ready; the real game engine deals the cards.
    for (const room of rooms) {
      for (const client of room.players) await engine.handle(client, { t: "ready" });
    }

    const deadline = Date.now() + 45000;
    while (Date.now() < deadline && rooms.some(room => !room.completed)) {
      for (const room of rooms) {
        if (room.completed) continue;
        for (const originalClient of room.players) {
          const client = clientById.get(originalClient.user.id);
          const state = latestState(client);
          if (!state || state.code !== room.code) continue;
          if (state.phase === "show" || state.phase === "over") {
            assert.ok((state.tricks || []).reduce((sum, value) => sum + value, 0) >= 7,
              "a completed hand must end when a team reaches seven tricks");
            room.completed = true;
            await engine.closeLeagueRoom(room.code);
            continue;
          }

          if (state.phase === "trump" && state.seat === state.hakem) {
            const key = room.code + ":" + state.hand_no + ":trump";
            if (!acted.has(key)) {
              acted.add(key);
              const counts = Object.fromEntries(suits.map(suit => [suit, state.hand.filter(card => card.endsWith(suit)).length]));
              const selectedSuit = suits.sort((a, b) => counts[b] - counts[a])[0];
              await engine.handle(client, { t: "trump", suit: selectedSuit });
            }
          } else if (state.phase === "play" && state.turn === state.seat && state.seat >= 0) {
            const completedTricks = (state.tricks || []).reduce((sum, value) => sum + value, 0);
            const key = [room.code, state.hand_no, completedTricks, state.trick?.length || 0, state.turn].join(":");
            if (acted.has(key)) continue;
            acted.add(key);

            if (!counters.invalidRejected && client.user.id === "qa-load-06") {
              await engine.handle(client, { t: "play", card: "NOT-A-CARD" });
              await wait(2);
              assert.ok(client.messages.some(message => message.t === "error" &&
                message.msg === "الان نمی‌توانید این کارت را بازی کنید"));
              counters.invalidRejected++;
            }

            // One player deliberately reconnects during an active hand.
            if (!reconnectedPlayer && client.user.id === "qa-load-08") {
              engine.close(client);
              const replacement = qaClient(client.user.id, client.name, client.style);
              clientById.set(client.user.id, replacement);
              await engine.handle(replacement, { t: "hello" });
              await wait(5);
              const resumed = latestState(replacement);
              assert.equal(resumed?.code, room.code, "reconnected player must return to the same room");
              assert.equal(resumed?.seat, state.seat, "reconnected player must retain the same seat");
              reconnectedPlayer = true;
              counters.reconnects++;
              continue;
            }

            if (client.style === "delayed") await wait(8);
            const current = latestState(client);
            if (!current || current.phase !== "play" || current.turn !== current.seat) continue;
            const card = chooseCard(current, client.style, counters.legalPlays);
            await engine.handle(client, { t: "play", card, hot: false });
            counters.legalPlays++;
          }
        }
      }
      await wait(5);
      for (const room of rooms) {
        if (room.completed) continue;
        const state = latestState(clientById.get(room.players[0].user.id));
        if (state?.phase === "show" || state?.phase === "over") {
          assert.ok((state.tricks || []).reduce((sum, value) => sum + value, 0) >= 7);
          room.completed = true;
          await engine.closeLeagueRoom(room.code);
        }
      }
    }

    assert.equal(rooms.filter(room => room.completed).length, 5,
      "all five bot-created rooms must complete one hand before deadline; diagnostics: " + JSON.stringify(rooms.map(room => ({ code: room.code, completed: room.completed, players: room.players.map(p => ({ id: p.user.id, types: p.messages.slice(-12).map(m => m.t), state: latestState(clientById.get(p.user.id)) && (({ phase, turn, hakem, trick, tricks, hand_no }) => ({ phase, turn, hakem, trick, tricks, hand_no }))(latestState(clientById.get(p.user.id))) })) }))));
    assert.equal(counters.invalidRejected, 1, "invalid card must be rejected");
    assert.equal(counters.reconnects, 1, "reconnect scenario must execute");
    assert.ok(counters.legalPlays >= 120, "the 20 players must perform at least 120 legal plays across five hands");
    assert.ok(counters.chats >= 1, "room chat must be exercised");
    assert.equal(apiCalls.fees, 5, "each bot-created room must reserve its own configured entry fee exactly once");
    assert.equal(apiCalls.payouts, 5, "each completed hand must invoke payout exactly once");
    assert.equal(apiCalls.roomChest >= 5, true, "room chest sync must be exercised in each room");
  } finally {
    for (const room of rooms) {
      try { await engine.closeLeagueRoom(room.code); } catch {}
    }
    for (const client of clientById.values()) engine.close(client);
    await engine.flush();
    await wait(1200);
    globalThis.fetch = originalFetch;
  }
});
