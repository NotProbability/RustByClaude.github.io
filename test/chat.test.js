const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { createServer } = require("../server");

const dataFile = path.join(__dirname, "chat-test-data.json");
let server;
let origin;
let aliceCookie;
let bobCookie;
let serverId;
let channelId;
let aliceId;
let bobId;

async function startServer() {
  server = createServer({ dataFile });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
}

async function stopServer() {
  if (!server) return;
  await new Promise((resolve) => server.close(resolve));
  server = null;
}

async function request(route, { cookie, method = "GET", body } = {}) {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json(), cookie: response.headers.get("set-cookie") };
}

function sessionCookie(value) {
  return value.split(";")[0];
}

before(async () => {
  fs.rmSync(dataFile, { force: true });
  await startServer();
});

after(async () => {
  await stopServer();
  fs.rmSync(dataFile, { force: true });
});

test("registers users, validates credentials, and protects private routes", async () => {
  const homepage = await fetch(origin);
  assert.equal(homepage.status, 200);
  assert.match(homepage.headers.get("content-type"), /text\/html/);
  const guide = await fetch(`${origin}/rust.html`);
  assert.equal(guide.status, 200);

  const alice = await request("/api/register", {
    method: "POST",
    body: { username: "alice_test", password: "a secure password" },
  });
  assert.equal(alice.status, 201);
  aliceCookie = sessionCookie(alice.cookie);
  aliceId = alice.data.user.id;

  const duplicate = await request("/api/register", {
    method: "POST",
    body: { username: "Alice_Test", password: "a secure password" },
  });
  assert.equal(duplicate.status, 409);

  const invalidPassword = await request("/api/register", {
    method: "POST",
    body: { username: "short", password: "tiny" },
  });
  assert.equal(invalidPassword.status, 400);
  assert.equal((await request("/api/servers")).status, 401);

  const wrongLogin = await request("/api/login", {
    method: "POST",
    body: { username: "alice_test", password: "not the password" },
  });
  assert.equal(wrongLogin.status, 401);

  const bob = await request("/api/register", {
    method: "POST",
    body: { username: "bob_test", password: "another secure password" },
  });
  assert.equal(bob.status, 201);
  bobCookie = sessionCookie(bob.cookie);
  bobId = bob.data.user.id;
});

test("creates and joins servers, persists channel and direct messages", async () => {
  const created = await request("/api/servers", {
    method: "POST",
    cookie: aliceCookie,
    body: { name: "Weekend Gardeners" },
  });
  assert.equal(created.status, 201);
  serverId = created.data.server.id;
  channelId = created.data.channel.id;
  assert.equal(created.data.channel.name, "general");

  const hiddenChannels = await request(`/api/servers/${serverId}/channels`, { cookie: bobCookie });
  assert.equal(hiddenChannels.status, 403);

  const discover = await request("/api/servers", { cookie: bobCookie });
  assert.equal(discover.data.servers[0].joined, false);
  assert.equal(discover.data.servers[0].memberCount, 1);
  const joined = await request(`/api/servers/${serverId}/join`, { method: "POST", cookie: bobCookie });
  assert.equal(joined.status, 200);
  assert.equal((await request(`/api/servers/${serverId}/join`, { method: "POST", cookie: bobCookie })).status, 200);

  const newChannel = await request(`/api/servers/${serverId}/channels`, {
    method: "POST",
    cookie: bobCookie,
    body: { name: "garden talk" },
  });
  assert.equal(newChannel.status, 201);
  assert.equal(newChannel.data.channel.name, "garden-talk");

  const posted = await request(`/api/channels/${channelId}/messages`, {
    method: "POST",
    cookie: aliceCookie,
    body: { text: "Hello from the first channel!" },
  });
  assert.equal(posted.status, 201);
  assert.equal(posted.data.message.sender, "alice_test");
  const readByBob = await request(`/api/channels/${channelId}/messages`, { cookie: bobCookie });
  assert.equal(readByBob.data.messages[0].text, "Hello from the first channel!");

  const dm = await request("/api/dms/bob_test/messages", {
    method: "POST",
    cookie: aliceCookie,
    body: { text: "A private hello." },
  });
  assert.equal(dm.status, 201);
  const bobDm = await request("/api/dms/alice_test/messages", { cookie: bobCookie });
  assert.equal(bobDm.data.messages[0].text, "A private hello.");
  assert.equal((await request("/api/dms", { cookie: bobCookie })).data.dms[0].user.id, aliceId);
  assert.equal((await request("/api/users?q=alice", { cookie: bobCookie })).data.users[0].id, aliceId);
  assert.notEqual(aliceId, bobId);

  const login = await request("/api/login", {
    method: "POST",
    body: { username: "alice_test", password: "a secure password" },
  });
  assert.equal(login.status, 200);
  const loginCookie = sessionCookie(login.cookie);
  assert.equal((await request("/api/me", { cookie: loginCookie })).data.user.id, aliceId);
  assert.equal((await request("/api/logout", { method: "POST", cookie: loginCookie })).status, 200);
  assert.equal((await request("/api/me", { cookie: loginCookie })).data.user, null);

  await stopServer();
  await startServer();
  const persisted = await request(`/api/channels/${channelId}/messages`, { cookie: bobCookie });
  assert.equal(persisted.data.messages[0].text, "Hello from the first channel!");
  const persistedDm = await request("/api/dms/bob_test/messages", { cookie: aliceCookie });
  assert.equal(persistedDm.data.messages[0].text, "A private hello.");
  assert.equal((await request("/api/me", { cookie: aliceCookie })).data.user.username, "alice_test");
});
