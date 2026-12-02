// A stdio MCP server that starts the real one at the first need.
//
// A session starts every server it declares and most sessions open no page: the two browser servers
// cost npx, a shell and a Node process each, at every tab, and timed out at thirty seconds on a
// saturated workstation — where the session then had no browser at all (measured on 2 December
// 2026). So the catalogue is answered from a copy kept on disk, written by the server itself the
// first time it ran, and the server starts when something other than the catalogue is asked for.
//
// WHAT IS ANSWERED FROM THE COPY: `initialize` and the lists. The copy is keyed by the server's pinned
// version, so a new version is asked again, and dropped when the client speaks another protocol
// version than the one it was made for. Without a copy, the server starts at once, exactly as it did
// before, and the copy is written on the way.
//
// `server/discover` IS ANSWERED HERE, as these servers answer it. Claude Code 2.1.334 asks it before
// `initialize`; 1.113.0 passed it on, and so started every server at every session (2 December 2026).
//
// AFTER THE FIRST NEED THIS IS A PIPE: the client's own `initialize` is replayed to the server, its
// answer dropped (the client already has one), and every line then passes untouched both ways.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

const REPLAY = "castalie-lazy-initialize";
const LISTS = ["tools/list", "prompts/list", "resources/list", "resources/templates/list"];

export function readCatalogue(file) {
  try {
    const kept = JSON.parse(readFileSync(file, "utf8"));
    return kept?.initialize?.protocolVersion && Array.isArray(kept?.lists?.["tools/list"]?.tools) ? kept : null;
  } catch { return null; }
}

function writeCatalogue(file, catalogue) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const partial = `${file}.${process.pid}.tmp`;
    writeFileSync(partial, JSON.stringify(catalogue));
    renameSync(partial, file);
  } catch { /* the next start asks the server again */ }
}

/**
 * @param start  starts the real server, its stdin and stdout piped; called once at most
 * @param file   where the catalogue is kept
 */
export function serveLazily({ start, file, input = process.stdin, output = process.stdout, exit = process.exit }) {
  let kept = readCatalogue(file);
  const send = (message) => output.write(JSON.stringify(message) + "\n");
  let child = null;
  let ready = false;                 // the server answered the replayed `initialize`
  let initialize = null;             // the client's own
  let pending = [];                  // what the client asked while the server was starting
  const asked = new Map();           // without a copy: the requests whose answers make one
  const seen = { lists: {} };

  function toServer(line) {
    if (!child) wake();
    if (ready) child.stdin.write(line + "\n"); else pending.push(line);
  }

  function wake() {
    child = start();
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message = null;
      try { message = JSON.parse(line); } catch { /* not ours to judge: passed on */ }
      if (message?.id === REPLAY && !("method" in message)) {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        ready = true;
        for (const waiting of pending.splice(0)) child.stdin.write(waiting + "\n");
        return;
      }
      if (message && asked.has(message.id) && message.result) {
        const method = asked.get(message.id);
        asked.delete(message.id);
        if (method === "initialize") seen.initialize = message.result;
        // A catalogue given in pages is not one this file can keep.
        else if (!message.result.nextCursor) seen.lists[method] = message.result;
        if (seen.initialize && seen.lists["tools/list"]) writeCatalogue(file, { ...seen, clientProtocol: initialize?.protocolVersion });
      }
      output.write(line + "\n");
    });
    child.on("exit", (code, signal) => exit(code ?? (signal ? 1 : 0)));
    if (kept && initialize) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: REPLAY, method: "initialize", params: initialize }) + "\n");
    else ready = true;
  }

  createInterface({ input }).on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return toServer(line); }
    if (!child && message.method === "server/discover") {
      return send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
    }
    if (message.method === "initialize") {
      initialize = message.params;
      if (kept && kept.clientProtocol && kept.clientProtocol !== initialize?.protocolVersion) kept = null;
    }
    if (!kept) {
      if (message.id !== undefined && (message.method === "initialize" || (LISTS.includes(message.method) && !message.params?.cursor))) asked.set(message.id, message.method);
      return toServer(line);
    }
    if (!child) {
      if (message.method === "initialize") return send({ jsonrpc: "2.0", id: message.id, result: kept.initialize });
      if (LISTS.includes(message.method) && kept.lists[message.method]) return send({ jsonrpc: "2.0", id: message.id, result: kept.lists[message.method] });
      if (message.method === "ping") return send({ jsonrpc: "2.0", id: message.id, result: {} });
      // A notification asks for nothing, `notifications/initialized` first among them.
      if (message.id === undefined) return undefined;
    } else if (message.method === "notifications/initialized") {
      return undefined;              // the replay sends its own
    }
    return toServer(line);
  }).on("close", () => {
    if (child) child.stdin.end(); else exit(0);
  });

  return { stop: (signal) => (child ? child.kill(signal) : exit(0)) };
}
