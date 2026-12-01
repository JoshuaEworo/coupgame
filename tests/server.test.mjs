// Server tests: run with `npm test`. Starts the server in-process with rooms in memory.
import assert from "node:assert/strict";
import { test, after } from "node:test";
import WebSocket from "ws";

process.env.COUP_STORE = "memory";
const { createApp } = await import("../netlify/server/app.mjs");
const quiet = { warn() {}, error() {}, log() {} };
const app = await createApp({ log: quiet });
const { server } = app;
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
after(async () => {
  await app.shutdown();
  app.wss.close();
  server.closeAllConnections?.();
  server.close();
});

const post = async (path, body) => {
  const res = await fetch(base + path, { method: "POST", body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

// A seated player: connects, says hello, keeps the latest state it was sent.
async function seat(code, identity) {
  const ws = new WebSocket(base.replace("http", "ws") + "/api/socket");
  const client = { ws, state: null, hostId: null, errors: [], acks: 0 };
  ws.on("message", (raw) => {
    const m = JSON.parse(raw);
    if (m.type === "state") Object.assign(client, { state: m.state, hostId: m.hostId });
    if (m.type === "error") client.errors.push(m);
    if (m.type === "ack") client.acks++;
  });
  await new Promise((r) => ws.on("open", r));
  ws.send(JSON.stringify({ type: "hello", protocol: 2, code, identity }));
  client.send = (m) => ws.send(JSON.stringify(m));
  client.intent = (command) => client.send({ type: "intent", command, phase: client.state?.phase.id, requestId: "t" });
  client.until = async (check, ms = 3000) => {
    const end = Date.now() + ms;
    while (!check(client)) {
      if (Date.now() > end) throw new Error("timed out waiting for state");
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return client;
}

test("create a room, join it, and see each other", async () => {
  const room = await post("/api/rooms", { name: "Joshua" });
  assert.equal(room.status, 200);
  assert.match(room.body.code, /^[A-Z2-9]{6}$/);
  const guest = await post("/api/join", { name: "Yasmine", code: room.body.code.toLowerCase() });
  assert.equal(guest.status, 200);
  const host = await seat(room.body.code, room.body.identity);
  await host.until((c) => c.state?.players.length === 2);
  assert.equal(host.hostId, room.body.identity.id);
  host.ws.close();
});

test("same name gets a number instead of a clash", async () => {
  const room = await post("/api/rooms", { name: "Sam" });
  const twin = await post("/api/join", { name: "Sam", code: room.body.code });
  assert.equal(twin.body.identity.name, "Sam 2");
});

test("a table holds six; the seventh is turned away", async () => {
  const room = await post("/api/rooms", { name: "Host" });
  for (let i = 0; i < 5; i++) assert.equal((await post("/api/join", { name: "P" + i, code: room.body.code })).status, 200);
  const seventh = await post("/api/join", { name: "Late", code: room.body.code });
  assert.equal(seventh.status, 409);
  assert.match(seventh.body.error, /full/i);
});

test("unknown codes and bad requests get clear errors", async () => {
  assert.equal((await post("/api/join", { name: "X", code: "ZZZZZZ" })).status, 404);
  const res = await fetch(base + "/api/rooms", { method: "POST", body: "{not json" });
  assert.equal(res.status, 400);
  assert.equal((await fetch(base + "/api/rooms")).status, 405);
});

test("a wrong token can't take someone's seat", async () => {
  const room = await post("/api/rooms", { name: "Owner" });
  const thief = await seat(room.body.code, { ...room.body.identity, token: "nope" });
  await thief.until((c) => c.errors.length > 0);
  assert.equal(thief.errors[0].fatal, true);
  assert.equal(thief.state, null);
});

test("only the host deals; nobody joins once dealt; hidden cards stay hidden", async () => {
  const room = await post("/api/rooms", { name: "Host" });
  const g = await post("/api/join", { name: "Guest", code: room.body.code });
  const host = await seat(room.body.code, room.body.identity);
  const guest = await seat(room.body.code, g.body.identity);
  await guest.until((c) => c.state?.players.every((p) => p.online));
  guest.intent({ type: "start" });
  await guest.until((c) => c.errors.length > 0);
  assert.match(guest.errors[0].message, /host/i);
  host.intent({ type: "add-bot" });
  await host.until((c) => c.state.players.length === 3);
  host.intent({ type: "start" });
  await guest.until((c) => c.state.phase.kind === "turn");
  const others = guest.state.players.filter((p) => p.id !== g.body.identity.id);
  assert.ok(others.every((p) => p.cards.every((c) => c.role === null)), "rivals' cards must be hidden");
  assert.ok(guest.state.players.find((p) => p.id === g.body.identity.id).cards.every((c) => c.role), "own cards are visible");
  const late = await post("/api/join", { name: "Late", code: room.body.code });
  assert.equal(late.status, 409);
  host.ws.close();
  guest.ws.close();
});

test("when the host leaves, the next connected player runs the table", async () => {
  const room = await post("/api/rooms", { name: "Host" });
  const g = await post("/api/join", { name: "Next", code: room.body.code });
  const host = await seat(room.body.code, room.body.identity);
  const guest = await seat(room.body.code, g.body.identity);
  await guest.until((c) => c.state?.players.length === 2);
  host.send({ type: "leave" });
  await guest.until((c) => c.hostId === g.body.identity.id && c.state.players.length === 1);
  guest.ws.close();
});

test("a disconnect keeps the seat; reconnecting picks it back up", async () => {
  const room = await post("/api/rooms", { name: "Host" });
  const g = await post("/api/join", { name: "Flaky", code: room.body.code });
  const host = await seat(room.body.code, room.body.identity);
  let guest = await seat(room.body.code, g.body.identity);
  await host.until((c) => c.state?.players.find((p) => p.name === "Flaky")?.online);
  guest.ws.close();
  await host.until((c) => c.state.players.find((p) => p.name === "Flaky").online === false);
  guest = await seat(room.body.code, g.body.identity);
  await host.until((c) => c.state.players.find((p) => p.name === "Flaky").online === true);
  host.ws.close();
  guest.ws.close();
});

test("bots finish a game on the server and the host can rematch", async () => {
  const room = await post("/api/rooms", { name: "Host" });
  const host = await seat(room.body.code, room.body.identity);
  await host.until((c) => c.state);
  host.intent({ type: "add-bot" });
  await host.until((c) => c.state.players.length === 2);
  host.intent({ type: "add-bot" });
  await host.until((c) => c.state.players.length === 3);
  host.intent({ type: "start" });
  await host.until((c) => c.state.phase.kind !== "lobby");
  // The host forfeits by leaving the game to the bots... instead, play Income and allow everything.
  const end = Date.now() + 60000;
  while (host.state.phase.kind !== "over" && Date.now() < end) {
    const s = host.state, f = s.phase, me = room.body.identity.id, mine = s.players.find((p) => p.id === me);
    if (f.kind === "turn" && f.actor === me) host.intent(mine.coins >= 10 ? { type: "action", action: "coup", target: s.players.find((p) => p.id !== me && p.cards.some((c) => c.alive)).id } : { type: "action", action: "income" });
    else if (f.eligible.includes(me) && !f.passed.includes(me)) host.intent({ type: "pass" });
    else if (f.kind === "lose" && f.actor === me) host.intent({ type: "lose", card: mine.cards.find((c) => c.alive).id });
    else if (f.kind === "prove" && f.actor === me) host.intent({ type: "concede" });
    else if (f.kind === "exchange" && f.actor === me) host.intent({ type: "exchange", cards: f.pool.slice(0, f.keep).map((c) => c.id) });
    const id = f.id;
    await host.until((c) => c.state.phase.id !== id, 8000).catch(() => {});
  }
  assert.equal(host.state.phase.kind, "over");
  host.intent({ type: "rematch" });
  await host.until((c) => c.state.phase.kind === "lobby");
  host.ws.close();
});
