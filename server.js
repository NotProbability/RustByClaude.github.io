const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { URL } = require("node:url");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DEFAULT_DATA_FILE = path.join(ROOT, "data", "chat.json");
const SESSION_COOKIE = "chat_session";
const MAX_BODY_BYTES = 16 * 1024;
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,24}$/;

function emptyDatabase() {
  return {
    users: [],
    sessions: [],
    servers: [],
    channels: [],
    memberships: [],
    channelMessages: [],
    dmMessages: [],
  };
}

function ensureDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify(emptyDatabase(), null, 2));
  }
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  const defaults = emptyDatabase();
  for (const key of Object.keys(defaults)) {
    if (!Array.isArray(parsed[key])) parsed[key] = defaults[key];
  }
  return parsed;
}

function createServer(options = {}) {
  const dataFile = options.dataFile || DEFAULT_DATA_FILE;
  let db = ensureDatabase(dataFile);

  function persist() {
    const temporaryFile = `${dataFile}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(db, null, 2), { mode: 0o600 });
    fs.renameSync(temporaryFile, dataFile);
  }

  function json(response, status, payload, headers = {}) {
    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    });
    response.end(JSON.stringify(payload));
  }

  function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
  }

  function readBody(request) {
    return new Promise((resolve, reject) => {
      let raw = "";
      request.on("data", (chunk) => {
        raw += chunk;
        if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
          reject(Object.assign(new Error("Request body is too large"), { status: 413 }));
          request.destroy();
        }
      });
      request.on("end", () => {
        if (!raw) return resolve({});
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(Object.assign(new Error("Request body must be valid JSON"), { status: 400 }));
        }
      });
      request.on("error", reject);
    });
  }

  function cookieValue(request, name) {
    const cookies = (request.headers.cookie || "").split(";");
    for (const cookie of cookies) {
      const separator = cookie.indexOf("=");
      if (separator < 0) continue;
      if (cookie.slice(0, separator).trim() === name) {
        return decodeURIComponent(cookie.slice(separator + 1).trim());
      }
    }
    return "";
  }

  function currentUser(request) {
    const token = cookieValue(request, SESSION_COOKIE);
    const session = db.sessions.find((item) => item.token === token);
    return session && db.users.find((user) => user.id === session.userId);
  }

  function requireUser(request) {
    const user = currentUser(request);
    if (!user) fail(401, "Please sign in to continue");
    return user;
  }

  function safeUser(user) {
    return { id: user.id, username: user.username, createdAt: user.createdAt };
  }

  function serverForMember(serverId, userId) {
    const server = db.servers.find((item) => item.id === serverId);
    if (!server) fail(404, "Server not found");
    if (!db.memberships.some((item) => item.serverId === serverId && item.userId === userId)) {
      fail(403, "Join this server to access it");
    }
    return server;
  }

  function channelForMember(channelId, userId) {
    const channel = db.channels.find((item) => item.id === channelId);
    if (!channel) fail(404, "Channel not found");
    serverForMember(channel.serverId, userId);
    return channel;
  }

  function cleanMessage(message) {
    return {
      id: message.id,
      senderId: message.senderId,
      sender: db.users.find((user) => user.id === message.senderId)?.username || "Unknown",
      text: message.text,
      createdAt: message.createdAt,
    };
  }

  function makeId() {
    return crypto.randomUUID();
  }

  async function handleApi(request, response, url) {
    const route = url.pathname;
    const method = request.method;
    const body = method === "POST" ? await readBody(request) : {};

    if (method === "POST" && route === "/api/register") {
      const username = typeof body.username === "string" ? body.username.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!USERNAME_PATTERN.test(username)) {
        fail(400, "Username must be 3–24 letters, numbers, or underscores");
      }
      if (password.length < 10 || password.length > 200) {
        fail(400, "Password must be at least 10 characters");
      }
      if (db.users.some((user) => user.username.toLowerCase() === username.toLowerCase())) {
        fail(409, "That username is already taken");
      }
      const salt = crypto.randomBytes(16).toString("hex");
      const passwordHash = crypto.scryptSync(password, salt, 64).toString("hex");
      const user = { id: makeId(), username, salt, passwordHash, createdAt: new Date().toISOString() };
      db.users.push(user);
      const token = crypto.randomBytes(32).toString("hex");
      db.sessions.push({ token, userId: user.id });
      persist();
      return json(response, 201, { user: safeUser(user) }, {
        "Set-Cookie": `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
      });
    }

    if (method === "POST" && route === "/api/login") {
      const username = typeof body.username === "string" ? body.username.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const user = db.users.find((item) => item.username.toLowerCase() === username.toLowerCase());
      if (!user || password.length > 200) fail(401, "Incorrect username or password");
      const candidate = crypto.scryptSync(password, user.salt, 64);
      const expected = Buffer.from(user.passwordHash, "hex");
      if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) {
        fail(401, "Incorrect username or password");
      }
      const token = crypto.randomBytes(32).toString("hex");
      db.sessions.push({ token, userId: user.id });
      persist();
      return json(response, 200, { user: safeUser(user) }, {
        "Set-Cookie": `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${process.env.NODE_ENV === "production" ? "; Secure" : ""}`,
      });
    }

    if (method === "POST" && route === "/api/logout") {
      const token = cookieValue(request, SESSION_COOKIE);
      db.sessions = db.sessions.filter((session) => session.token !== token);
      persist();
      return json(response, 200, { ok: true }, {
        "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
      });
    }

    if (method === "GET" && route === "/api/me") {
      const user = currentUser(request);
      return json(response, 200, { user: user ? safeUser(user) : null });
    }

    const user = requireUser(request);

    if (method === "GET" && route === "/api/servers") {
      const joined = new Set(db.memberships.filter((item) => item.userId === user.id).map((item) => item.serverId));
      const servers = db.servers.map((server) => ({
        ...server,
        joined: joined.has(server.id),
        memberCount: db.memberships.filter((item) => item.serverId === server.id).length,
      }));
      return json(response, 200, { servers });
    }

    if (method === "POST" && route === "/api/servers") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (name.length < 2 || name.length > 48) fail(400, "Server name must be 2–48 characters");
      const server = { id: makeId(), name, ownerId: user.id, createdAt: new Date().toISOString() };
      db.servers.push(server);
      db.memberships.push({ serverId: server.id, userId: user.id });
      const channel = { id: makeId(), serverId: server.id, name: "general", createdAt: new Date().toISOString() };
      db.channels.push(channel);
      persist();
      return json(response, 201, { server, channel });
    }

    const joinMatch = route.match(/^\/api\/servers\/([^/]+)\/join$/);
    if (method === "POST" && joinMatch) {
      const server = db.servers.find((item) => item.id === joinMatch[1]);
      if (!server) fail(404, "Server not found");
      if (!db.memberships.some((item) => item.serverId === server.id && item.userId === user.id)) {
        db.memberships.push({ serverId: server.id, userId: user.id });
        persist();
      }
      return json(response, 200, { server });
    }

    const channelsMatch = route.match(/^\/api\/servers\/([^/]+)\/channels$/);
    if (method === "GET" && channelsMatch) {
      serverForMember(channelsMatch[1], user.id);
      const channels = db.channels.filter((channel) => channel.serverId === channelsMatch[1]);
      return json(response, 200, { channels });
    }
    if (method === "POST" && channelsMatch) {
      serverForMember(channelsMatch[1], user.id);
      const name = typeof body.name === "string" ? body.name.trim().toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-") : "";
      if (name.length < 2 || name.length > 32) fail(400, "Channel name must be 2–32 letters, numbers, or hyphens");
      if (db.channels.some((channel) => channel.serverId === channelsMatch[1] && channel.name === name)) {
        fail(409, "That channel already exists");
      }
      const channel = { id: makeId(), serverId: channelsMatch[1], name, createdAt: new Date().toISOString() };
      db.channels.push(channel);
      persist();
      return json(response, 201, { channel });
    }

    const membersMatch = route.match(/^\/api\/servers\/([^/]+)\/members$/);
    if (method === "GET" && membersMatch) {
      serverForMember(membersMatch[1], user.id);
      const members = db.memberships
        .filter((item) => item.serverId === membersMatch[1])
        .map((item) => safeUser(db.users.find((candidate) => candidate.id === item.userId)));
      return json(response, 200, { members });
    }

    const channelMessagesMatch = route.match(/^\/api\/channels\/([^/]+)\/messages$/);
    if (method === "GET" && channelMessagesMatch) {
      channelForMember(channelMessagesMatch[1], user.id);
      const messages = db.channelMessages
        .filter((message) => message.channelId === channelMessagesMatch[1])
        .slice(-100)
        .map(cleanMessage);
      return json(response, 200, { messages });
    }
    if (method === "POST" && channelMessagesMatch) {
      channelForMember(channelMessagesMatch[1], user.id);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > 2000) fail(400, "Message must be 1–2,000 characters");
      const message = {
        id: makeId(), channelId: channelMessagesMatch[1], senderId: user.id,
        text, createdAt: new Date().toISOString(),
      };
      db.channelMessages.push(message);
      persist();
      return json(response, 201, { message: cleanMessage(message) });
    }

    if (method === "GET" && route === "/api/users") {
      const query = (url.searchParams.get("q") || "").trim().toLowerCase();
      const users = db.users
        .filter((item) => item.id !== user.id && (!query || item.username.toLowerCase().includes(query)))
        .slice(0, 30)
        .map(safeUser);
      return json(response, 200, { users });
    }

    if (method === "GET" && route === "/api/dms") {
      const conversations = new Map();
      for (const message of db.dmMessages) {
        if (message.senderId !== user.id && message.recipientId !== user.id) continue;
        const peerId = message.senderId === user.id ? message.recipientId : message.senderId;
        const current = conversations.get(peerId);
        if (!current || current.createdAt < message.createdAt) {
          conversations.set(peerId, { peerId, lastMessage: message.text, createdAt: message.createdAt });
        }
      }
      const dms = [...conversations.values()]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((item) => ({ ...item, user: safeUser(db.users.find((candidate) => candidate.id === item.peerId)) }));
      return json(response, 200, { dms });
    }

    const dmMatch = route.match(/^\/api\/dms\/([^/]+)\/messages$/);
    if ((method === "GET" || method === "POST") && dmMatch) {
      const peer = db.users.find((candidate) => candidate.username.toLowerCase() === decodeURIComponent(dmMatch[1]).toLowerCase());
      if (!peer || peer.id === user.id) fail(404, "User not found");
      if (method === "GET") {
        const messages = db.dmMessages
          .filter((message) =>
            (message.senderId === user.id && message.recipientId === peer.id) ||
            (message.senderId === peer.id && message.recipientId === user.id))
          .slice(-100)
          .map(cleanMessage);
        return json(response, 200, { user: safeUser(peer), messages });
      }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > 2000) fail(400, "Message must be 1–2,000 characters");
      const message = {
        id: makeId(), senderId: user.id, recipientId: peer.id,
        text, createdAt: new Date().toISOString(),
      };
      db.dmMessages.push(message);
      persist();
      return json(response, 201, { message: cleanMessage(message) });
    }

    fail(404, "Route not found");
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    try {
      if (url.pathname.startsWith("/api/")) {
        await handleApi(request, response, url);
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { Allow: "GET, HEAD" });
        response.end();
        return;
      }
      const requestedPath = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
      const file = requestedPath === "rust.html"
        ? path.join(ROOT, "rust.html")
        : path.resolve(PUBLIC_DIR, requestedPath);
      if (requestedPath !== "rust.html" && file !== PUBLIC_DIR && !file.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
        response.writeHead(403);
        response.end();
        return;
      }
      let content;
      try {
        content = fs.readFileSync(file);
      } catch {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
      response.writeHead(200, {
        "Content-Type": types[path.extname(file)] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      });
      response.end(request.method === "HEAD" ? undefined : content);
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      json(response, error.status || 500, { error: error.status ? error.message : "Something went wrong" });
    }
  });

  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const server = createServer({ dataFile: process.env.CHAT_DATA_FILE || DEFAULT_DATA_FILE });
  server.listen(port, "0.0.0.0", () => {
    console.log(`Chat MVP listening on http://localhost:${port}`);
  });
}

module.exports = { createServer };
