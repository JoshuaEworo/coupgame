// HTTP + WebSocket server for online rooms.
//   POST /api/rooms   { name }        -> { code, identity }
//   POST /api/join    { name, code }  -> { code, identity }
//   GET  /api/health                  -> { ok, rooms, store }
//   WS   /api/socket  hello / intent / chat / ping / leave
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { WebSocketServer } from "ws";
import { createRooms, HttpError } from "./rooms.mjs";
import { createStore } from "./store.mjs";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 2048) {
  return new Promise((resolve, reject) => {
    let size = 0, data = "";
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, "Request too large."));
        req.destroy();
      } else data += chunk;
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new HttpError(400, "Bad request."));
      }
    });
    req.on("error", reject);
  });
}

// staticDir is only for running everything locally without the Netlify CLI.
export async function createApp({ staticDir = null, log = console } = {}) {
  const store = await createStore({ log });
  const rooms = createRooms({ store, log });

  async function serveStatic(req, res) {
    const path = new URL(req.url, "http://x").pathname;
    const file = normalize(join(staticDir, path === "/" ? "index.html" : path));
    if (!file.startsWith(normalize(staticDir))) return json(res, 403, { error: "Forbidden" });
    try {
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("Not found");
    }
  }

  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    try {
      if (path === "/api/health") return json(res, 200, { ok: true, rooms: rooms.rooms.size, store: store.kind });
      if (path === "/api/rooms" || path === "/api/join") {
        if (req.method !== "POST") return json(res, 405, { error: "Use POST." });
        const body = await readBody(req);
        const result = path === "/api/rooms" ? await rooms.create(body.name) : await rooms.join(body.name, body.code);
        return json(res, 200, result);
      }
      if (path.startsWith("/api/")) return json(res, 404, { error: "Not found." });
      if (staticDir) return serveStatic(req, res);
      return json(res, 404, { error: "Not found." });
    } catch (e) {
      if (!(e instanceof HttpError)) log.error(e);
      return json(res, e.status || 500, { error: e instanceof HttpError ? e.message : "The table hit a snag. Try again." });
    }
  });

  const wss = new WebSocketServer({ server, path: "/api/socket", maxPayload: 8 * 1024 });
  wss.on("connection", (ws) => {
    ws.on("message", (data) => rooms.message(ws, String(data)).catch((e) => log.error("message failed", e)));
    ws.on("close", () => rooms.closed(ws));
    ws.on("error", () => {});
  });

  async function shutdown() {
    await rooms.flush();
    // 1012 tells the browser the server is restarting, so it reconnects right away.
    for (const ws of wss.clients) ws.close(1012, "Server restarting");
    rooms.stop();
  }

  return { server, wss, rooms, store, shutdown };
}
