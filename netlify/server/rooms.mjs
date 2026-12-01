// Room logic for online Coup tables. One CoupEngine per room; the server is the only
// place the full game state exists, and each player is sent a view with only their own
// hidden cards.
import engineModule from "../../src/game/engine.cjs";
import botsModule from "../../src/game/bots.cjs";

const { CoupEngine, uid, randomInt, cleanName } = engineModule;
const { createBotBrain } = botsModule;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BOT_NAMES = ["Vesper", "The Regent", "Sable", "Saint", "Mr. Gold"];
const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // rooms survive a day without activity
const MEMORY_TTL_MS = 60 * 60 * 1000; // idle rooms leave memory after an hour (still saved)
const MAX_ROOMS = 2000;
// Readable pauses so people can follow what bots do (mirrors the practice table).
const BOT_BEAT = { turn: [700, 400], prove: [700, 250], lose: [650, 250], exchange: [900, 300], claim: [550, 300], block: [550, 300], blockClaim: [550, 300] };
const EVENT_BEAT = { action: 1050, challenge: 1000, block: 1000, proof: 1600, reveal: 1000 };

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createRooms({ store, log = console }) {
  const rooms = new Map(); // code -> room

  const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  const newPlayer = (name, bot = false) => ({ id: uid(), token: uid() + uid(), name, bot, online: false, coins: 0, cards: [] });
  const identity = (p) => ({ id: p.id, token: p.token, name: p.name });

  function uniqueName(E, wanted) {
    let name = cleanName(wanted), n = 2;
    while (E.players.some((p) => p.name === name)) name = `${cleanName(wanted).slice(0, 19)} ${n++}`;
    return name;
  }

  function makeRoom(code, E) {
    const room = { code, E, sockets: new Map(), botTimer: null, saveTimer: null, touched: Date.now(), seenEvents: new Set(), chatAt: new Map() };
    room.brain = createBotBrain({ getEngine: () => room.E, getLevel: () => "sharp", randomInt });
    rooms.set(code, room);
    return room;
  }

  async function getRoom(code) {
    code = String(code || "").toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) return null;
    if (rooms.has(code)) return rooms.get(code);
    const saved = await store.load(code);
    if (!saved || Date.now() - (saved.touched || 0) > ROOM_TTL_MS) return null;
    if (rooms.has(code)) return rooms.get(code); // loaded concurrently
    const E = Object.assign(new CoupEngine(saved.engine.players[0]), saved.engine);
    E.players.forEach((p) => (p.online = false)); // nobody is connected after a restart
    const room = makeRoom(code, E);
    room.touched = saved.touched;
    (E.events || []).forEach((e) => room.seenEvents.add(e.id));
    scheduleBots(room);
    return room;
  }

  function save(room, now = false) {
    clearTimeout(room.saveTimer);
    const write = () => store.save(room.code, { touched: room.touched, engine: room.E }).catch((e) => log.warn("save failed", e?.message));
    if (now) return write();
    room.saveTimer = setTimeout(write, 800);
  }

  function hostId(room) {
    const humans = room.E.players.filter((p) => !p.bot);
    return (humans.find((p) => p.online) || humans[0] || room.E.players[0])?.id || null;
  }

  function send(ws, message) {
    if (ws.readyState === 1) ws.send(JSON.stringify(message));
  }

  function broadcast(room) {
    const host = hostId(room);
    for (const [pid, sockets] of room.sockets) {
      if (!room.E.player(pid)) continue;
      const state = room.E.view(pid);
      for (const ws of sockets) send(ws, { type: "state", state, hostId: host });
    }
  }

  function touch(room) {
    room.touched = Date.now();
    save(room);
  }

  // ---- Bots ----
  function beatFor(room) {
    let extra = 0;
    for (const e of room.E.events || []) {
      if (room.seenEvents.has(e.id)) continue;
      room.seenEvents.add(e.id);
      extra += EVENT_BEAT[e.type] || 0;
    }
    if (room.seenEvents.size > 400) room.seenEvents = new Set((room.E.events || []).map((e) => e.id));
    return Math.min(extra, 2600);
  }

  function scheduleBots(room) {
    clearTimeout(room.botTimer);
    const E = room.E, f = E.phase;
    if (["lobby", "over"].includes(f.kind)) return;
    const solo = ["turn", "prove", "lose", "exchange"].includes(f.kind);
    const actors = solo ? [E.player(f.actor)].filter((p) => p?.bot) : E.players.filter((p) => p.bot && E.eligible().includes(p.id) && !f.passed.includes(p.id));
    if (!actors.length) return;
    const [base, spread] = BOT_BEAT[f.kind] || [700, 300];
    const beat = beatFor(room);
    const wait = solo ? Math.max(base + randomInt(spread), beat + 250) : Math.max(base + randomInt(spread), beat - 450);
    room.botTimer = setTimeout(() => {
      if (room.E !== E || E.phase.id !== f.id) return;
      try {
        for (const bot of solo ? actors : actors.sort(() => randomInt(3) - 1)) {
          if (E.phase.id !== f.id) break;
          const command = room.brain(bot);
          if (command) E.command(bot.id, command, f.id);
        }
      } catch (e) {
        log.error("bot move failed", e);
      }
      touch(room);
      broadcast(room);
      scheduleBots(room);
    }, wait);
  }

  // ---- HTTP: create and join ----
  async function create(name) {
    if (rooms.size >= MAX_ROOMS) throw new HttpError(503, "The court is full right now. Try again in a minute.");
    let code;
    do code = newCode();
    while (rooms.has(code) || (await store.load(code)));
    const host = newPlayer(cleanName(name));
    const room = makeRoom(code, new CoupEngine(host));
    room.E.note(host.name + " opened the table.");
    await save(room, true);
    return { code, identity: identity(host) };
  }

  async function join(name, code) {
    const room = await getRoom(code);
    if (!room) throw new HttpError(404, "No open table with that code.");
    if (room.E.phase.kind !== "lobby") throw new HttpError(409, "That game has already started. Ask the host for the next round.");
    const p = newPlayer(uniqueName(room.E, name));
    try {
      room.E.add(p);
    } catch (e) {
      throw new HttpError(409, e.message);
    }
    touch(room);
    broadcast(room);
    return { code: room.code, identity: identity(p) };
  }

  // ---- WebSocket ----
  async function hello(ws, m) {
    if (m.protocol !== 2) return send(ws, { type: "error", fatal: true, message: "Refresh the page to get the latest version of the game." });
    const room = await getRoom(m.code);
    if (!room) return send(ws, { type: "error", fatal: true, message: "This table has closed. Start a new room." });
    const p = room.E.player(m.identity?.id);
    if (!p || p.bot || p.token !== m.identity?.token) return send(ws, { type: "error", fatal: true, message: "You no longer have a seat at this table." });
    ws.room = room;
    ws.pid = p.id;
    if (!room.sockets.has(p.id)) room.sockets.set(p.id, new Set());
    room.sockets.get(p.id).add(ws);
    p.online = true;
    touch(room);
    broadcast(room);
    scheduleBots(room);
  }

  function rematch(room) {
    const E = room.E;
    if (E.phase.kind !== "over") throw new Error("The game is still going.");
    E.phaseTo("lobby");
    E.pending = null;
    E.players = E.players.filter((p) => p.bot || p.online);
    E.players.forEach((p) => {
      p.cards = [];
      p.coins = 0;
    });
    E.log = [];
    E.note("A new table. Old grudges.");
  }

  function kick(room, id, message) {
    for (const ws of room.sockets.get(id) || []) {
      send(ws, { type: "error", fatal: true, message });
      ws.room = null;
      ws.close();
    }
    room.sockets.delete(id);
  }

  function intent(ws, m) {
    const room = ws.room, E = room.E, c = m.command || {}, isHost = ws.pid === hostId(room);
    const hostOnly = () => {
      if (!isHost) throw new Error("Only the host can do that.");
    };
    if (c.type === "start") {
      hostOnly();
      if (E.phase.kind !== "lobby") throw new Error("The cards are already dealt.");
      E.start();
    } else if (c.type === "add-bot") {
      hostOnly();
      const name = BOT_NAMES.find((n) => !E.players.some((p) => p.name === n)) || uniqueName(E, "Courtier");
      E.add({ ...newPlayer(name, true), online: true });
    } else if (c.type === "remove") {
      hostOnly();
      if (!E.player(c.id) || c.id === ws.pid) throw new Error("You can't remove that seat.");
      const lobby = E.phase.kind === "lobby";
      E.forfeit(c.id);
      kick(room, c.id, lobby ? "The host removed you from the table." : "The host exiled you from this game.");
    } else if (c.type === "rematch") {
      hostOnly();
      rematch(room);
    } else {
      E.command(ws.pid, c, m.phase);
    }
  }

  function chat(ws, text) {
    const room = ws.room, now = Date.now();
    text = String(text || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180);
    if (!text || now - (room.chatAt.get(ws.pid) || 0) < 700) return;
    room.chatAt.set(ws.pid, now);
    room.E.note(room.E.name(ws.pid) + ": " + text, "chat");
  }

  function leave(ws) {
    const room = ws.room;
    room.E.forfeit(ws.pid);
    room.sockets.get(ws.pid)?.delete(ws);
    if (!room.sockets.get(ws.pid)?.size) room.sockets.delete(ws.pid);
    ws.room = null;
    if (!room.E.players.some((p) => !p.bot)) {
      clearTimeout(room.botTimer);
      rooms.delete(room.code);
      store.remove(room.code).catch(() => {});
      return;
    }
    touch(room);
    broadcast(room);
    scheduleBots(room);
  }

  async function message(ws, raw) {
    if (raw.length > 4096) return;
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.type === "ping") return send(ws, { type: "pong" });
    if (!ws.room) {
      if (m.type === "hello") await hello(ws, m);
      return;
    }
    const room = ws.room;
    try {
      if (m.type === "intent") {
        intent(ws, m);
        send(ws, { type: "ack", requestId: m.requestId });
      } else if (m.type === "chat") chat(ws, m.text);
      else if (m.type === "leave") return leave(ws);
      else return;
    } catch (e) {
      send(ws, { type: "error", message: e.message || "That move didn't go through." });
    }
    touch(room);
    broadcast(room);
    scheduleBots(room);
  }

  function closed(ws) {
    const room = ws.room;
    if (!room) return;
    const set = room.sockets.get(ws.pid);
    set?.delete(ws);
    if (set && !set.size) {
      room.sockets.delete(ws.pid);
      const p = room.E.player(ws.pid);
      if (p) p.online = false;
      touch(room);
      broadcast(room);
    }
  }

  // Forget idle rooms: out of memory after an hour, deleted after a day.
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (room.sockets.size) continue;
      if (now - room.touched > MEMORY_TTL_MS) {
        clearTimeout(room.botTimer);
        rooms.delete(code);
        if (now - room.touched > ROOM_TTL_MS) store.remove(code).catch(() => {});
      }
    }
  }, 5 * 60 * 1000);
  sweeper.unref?.();

  async function flush() {
    await Promise.all([...rooms.values()].map((room) => save(room, true)));
  }

  function stop() {
    clearInterval(sweeper);
    for (const room of rooms.values()) {
      clearTimeout(room.botTimer);
      clearTimeout(room.saveTimer);
    }
  }

  return { create, join, message, closed, flush, stop, rooms };
}
