// The browser servers start at the first need, and the session sees no difference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { serveLazily } from "./lazy-mcp.mjs";

const TOOLS = { tools: [{ name: "browser_navigate" }] };
const INIT = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } };

// A server in this process: answers like a real one and keeps what it was sent.
function fakeServer() {
  const server = new EventEmitter();
  server.stdin = new PassThrough();
  server.stdout = new PassThrough();
  server.received = [];
  server.kill = () => {};
  createInterface({ input: server.stdin }).on("line", (line) => {
    const message = JSON.parse(line);
    server.received.push(message);
    if (message.id === undefined) return;
    const result = message.method === "initialize" ? INIT : message.method === "tools/list" ? TOOLS : { content: [{ type: "text", text: "done" }] };
    server.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n");
  });
  return server;
}

function session(file) {
  const input = new PassThrough();
  const output = new PassThrough();
  const answers = [];
  const servers = [];
  createInterface({ input: output }).on("line", (line) => answers.push(JSON.parse(line)));
  serveLazily({ file, input, output, exit: () => {}, start: () => { const s = fakeServer(); servers.push(s); return s; } });
  const ask = (message) => input.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  return { ask, settle, answers, servers };
}

const open = async (s) => {
  s.ask({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  s.ask({ method: "notifications/initialized" });
  s.ask({ id: 2, method: "tools/list" });
  await s.settle();
};

test("the first session starts the server and keeps its catalogue", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "cs-lazy-")), "kept.json");
  const s = session(file);
  await open(s);
  assert.equal(s.servers.length, 1);
  assert.deepEqual(s.answers.map((a) => a.id), [1, 2]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).lists["tools/list"], TOOLS);
});

test("the next one opens without it, and starts it at the first call", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "cs-lazy-")), "kept.json");
  await open(session(file));
  const s = session(file);
  await open(s);
  assert.equal(s.servers.length, 0, "opening starts nothing");
  assert.deepEqual(s.answers, [{ jsonrpc: "2.0", id: 1, result: INIT }, { jsonrpc: "2.0", id: 2, result: TOOLS }]);

  s.ask({ id: 3, method: "tools/call", params: { name: "browser_navigate", arguments: {} } });
  await s.settle();
  assert.equal(s.servers.length, 1);
  assert.deepEqual(s.servers[0].received.map((m) => m.method), ["initialize", "notifications/initialized", "tools/call"]);
  assert.equal(s.servers[0].received[0].params.clientInfo.name, "t", "the server meets the session's own client");
  assert.deepEqual(s.answers.map((a) => a.id), [1, 2, 3], "the replayed initialize is answered to nobody");
});

// Claude Code 2.1.334 asks it before `initialize`, of every server, at every session.
test("being discovered starts nothing", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "cs-lazy-")), "kept.json");
  await open(session(file));
  const s = session(file);
  s.ask({ id: "server-discover-probe-1", method: "server/discover" });
  await open(s);
  assert.equal(s.servers.length, 0);
  assert.equal(s.answers[0].error.code, -32601);
  assert.deepEqual(s.answers.slice(1).map((a) => a.id), [1, 2]);
});

test("a client of another protocol version asks the server again", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "cs-lazy-")), "kept.json");
  await open(session(file));
  const s = session(file);
  s.ask({ id: 1, method: "initialize", params: { protocolVersion: "2027-01-01", capabilities: {}, clientInfo: { name: "t", version: "2" } } });
  await s.settle();
  assert.equal(s.servers.length, 1);
});

test("two calls in one breath start one server, in order", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "cs-lazy-")), "kept.json");
  await open(session(file));
  const s = session(file);
  await open(s);
  s.ask({ id: 3, method: "tools/call", params: {} });
  s.ask({ id: 4, method: "tools/call", params: {} });
  await s.settle();
  assert.equal(s.servers.length, 1);
  assert.deepEqual(s.answers.map((a) => a.id), [1, 2, 3, 4]);
});
