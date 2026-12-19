// `cs worktrees take | give-back | pool` and the guard hook, replayed on throwaway repositories. No network.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { worktreeAdds } from "./worktree-pool-command.mjs";
import { callerOf, giveBack, PoolError, poolState, readRegister, runPool, take } from "./worktree-pool.mjs";
import { poolOf, readPool, slotNumber, slotPath } from "./worktree-settings.mjs";
import { gitDirOf, sweepRepo } from "./worktree-sweep.mjs";

const HOUR = 3_600_000;
const HERE = dirname(fileURLToPath(import.meta.url));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const samePath = (a, b) => (process.platform === "linux" ? a === b : a.toLowerCase() === b.toLowerCase());

function write(root, path, body) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), body);
}

/** A remote, a main checkout that commits `declaration` on its default branch, and an empty Claude folder. */
function fixture(declaration = { pool: { size: 2 } }) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "cs-pool-")));
  const main = join(base, "app");
  const configDir = join(base, "claude");
  mkdirSync(join(configDir, "sessions"), { recursive: true });
  git(base, "init", "-q", "--bare", "-b", "main", join(base, "remote.git"));
  git(base, "clone", "-q", join(base, "remote.git"), main);
  for (const [k, v] of [["user.email", "t@example.test"], ["user.name", "t"], ["gc.auto", "0"]]) git(main, "config", k, v);
  write(main, ".gitignore", "bin/\n.env\n");
  write(main, "src/app.js", "export const x = 1;\n");
  if (declaration) write(main, ".castalie/worktrees.json", JSON.stringify(declaration));
  git(main, "add", "-A");
  git(main, "commit", "-qm", "base");
  git(main, "push", "-q", "origin", "main");
  git(main, "remote", "set-head", "origin", "main");
  // The test's own process stands for the session that takes.
  const options = { configDirs: [configDir], env: {}, pid: process.pid };
  const session = (pid, cwd, extra = {}) => writeFileSync(join(configDir, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: `s-${pid}`, procStart: "1", cwd, name: `tab-${pid}`, ...extra }));
  return { base, main, configDir, options, session, slot: (n) => join(base, `app-wt${n}`) };
}

const DEAD = 999_999;
/** The session that took copy `n` is gone. */
function orphan(f, n) {
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  const register = JSON.parse(readFileSync(file, "utf8"));
  register.slots[n].pid = DEAD;
  writeFileSync(file, JSON.stringify(register));
}
const stateOf = (f, n, extra = {}) => poolState(f.main, { ...f.options, ...extra }).states[n - 1];

test("the declaration: a size, a name carrying {n}, or an explicit no", () => {
  assert.equal(readPool("{}"), null);
  assert.equal(readPool(null), null);
  assert.deepEqual(readPool('{"pool": false}'), { off: true });
  assert.deepEqual(readPool('{"pool": {"size": 8}}'), { size: 8, name: "{repo}-wt{n}" });
  for (const bad of [{ size: 0 }, { size: 65 }, { size: "8" }, { size: 2.5 }, {}, 8, { size: 2, name: "fixed" }, { size: 2, name: "../{n}" }, { size: 2, name: "a/{n}" }, { size: 2, name: "{n}-{n}" }]) {
    assert.ok(readPool(JSON.stringify({ pool: bad })).invalid, JSON.stringify(bad));
  }
  const pool = readPool('{"pool": {"size": 3, "name": "wt-{n}"}}');
  const main = join(tmpdir(), "any", "app");
  assert.equal(basename(slotPath(main, pool, 2)), "wt-2");
  assert.equal(slotNumber(main, pool, join(tmpdir(), "any", "wt-3")), 3);
  assert.equal(slotNumber(main, pool, join(tmpdir(), "any", "wt-4")), null, "past the size, it is not a copy of the pool");
});

test("take creates, then reuses, always on the default branch of the server; the branch a copy is on changes nothing", () => {
  const f = fixture();
  const first = take(f.main, { ...f.options, label: "first" });
  assert.equal(first.n, 1);
  assert.ok(samePath(first.path, f.slot(1)));
  // Work pushed on a branch that also raises the number for itself: ignored.
  git(first.path, "checkout", "-q", "-b", "feat/x");
  write(first.path, ".castalie/worktrees.json", '{"pool": {"size": 50}}');
  git(first.path, "commit", "-qam", "raise");
  assert.throws(() => giveBack(f.main, "1", f.options), (e) => e instanceof PoolError && /pushed nowhere/.test(e.message));
  git(first.path, "push", "-q", "origin", "feat/x");
  assert.equal(poolOf(f.main, "origin/main").size, 2);
  // Meanwhile the default branch moved on the server, unknown to this clone.
  const other = join(f.base, "other");
  git(f.base, "clone", "-q", join(f.base, "remote.git"), other);
  write(other, "src/new.js", "1\n");
  git(other, "add", "-A");
  git(other, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-qm", "moved");
  git(other, "push", "-q", "origin", "main");

  assert.equal(giveBack(first.path, undefined, f.options).n, 1);
  const again = take(f.main, f.options);
  assert.equal(again.n, 1, "the copy given back, not a second one");
  assert.equal(git(again.path, "rev-parse", "HEAD"), git(other, "rev-parse", "HEAD"));
  assert.ok(existsSync(join(again.path, "src", "new.js")));
  assert.equal(git(f.main, "rev-parse", "--verify", "-q", "feat/x").length, 40, "the branch itself is kept");
});

test("takers at the same instant get different copies, and the one too many reads who holds what", async () => {
  const f = fixture({ pool: { size: 3 } });
  const cli = join(HERE, "cs.mjs");
  const run = (label) => new Promise((done) => {
    const child = spawn(process.execPath, [cli, "worktrees", "take", "--for", label, "--pid", String(process.pid)], { cwd: f.main, env: { ...process.env, CLAUDE_CONFIG_DIR: f.configDir, HOME: f.base, USERPROFILE: f.base } });
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", (code) => done({ code, out: out.trim(), err }));
  });
  const results = await Promise.all(["a", "b", "c", "d"].map(run));
  const given = results.filter((r) => r.code === 0).map((r) => r.out);
  assert.equal(given.length, 3, JSON.stringify(results));
  assert.equal(new Set(given).size, 3);
  const full = results.find((r) => r.code === 3);
  assert.match(full.err, /none of its 3 copies is free/);
  assert.equal(full.err.match(new RegExp(`PID ${process.pid}`, "g")).length, 3);
  assert.equal(git(f.main, "worktree", "list").split("\n").length, 4);
});

test("a copy with a modified file, a new file, or a commit pushed nowhere is neither handed out nor reset", () => {
  const f = fixture({ pool: { size: 3 } });
  for (let n = 1; n <= 3; n++) take(f.main, f.options);
  for (let n = 1; n <= 3; n++) orphan(f, n);
  write(f.slot(1), "src/app.js", "changed\n");
  write(f.slot(2), "draft.md", "new\n");
  write(f.slot(3), "src/app.js", "committed\n");
  git(f.slot(3), "commit", "-qam", "on a detached head");
  const sha = git(f.slot(3), "rev-parse", "HEAD");

  const got = take(f.main, f.options);
  assert.equal(got.full, true);
  assert.deepEqual(got.states.map((s) => [s.state, s.why]), [["work", "1 file not committed"], ["work", "1 file not committed"], ["work", "commits pushed nowhere"]]);
  assert.equal(readFileSync(join(f.slot(1), "src", "app.js"), "utf8"), "changed\n");
  assert.ok(existsSync(join(f.slot(2), "draft.md")));
  assert.equal(git(f.slot(3), "rev-parse", "HEAD"), sha);
  for (const n of ["1", "2", "3"]) assert.throws(() => giveBack(f.main, n, f.options), /stays held/);
});

test("who holds a copy: a live session, a session open in it, a forgotten one after a day, nobody once it ended", () => {
  const f = fixture();
  take(f.main, { ...f.options, label: "invoices" });
  assert.match(stateOf(f, 1).why, /« invoices », PID/);
  // Held by a live process that is not the caller.
  assert.throws(() => giveBack(f.main, "1", { ...f.options, pid: process.ppid }), /is held by/);
  assert.equal(stateOf(f, 1, { now: Date.now() + 25 * HOUR }).state, "forgotten");
  orphan(f, 1);
  assert.equal(stateOf(f, 1).state, "free", "its session is gone and nothing is lost");
  f.session(process.pid, join(f.slot(1), "src"));
  assert.match(stateOf(f, 1, { now: Date.now() + 25 * HOUR }).why, /is open in it/, "a session open in it holds it, registered or not");
  assert.equal(take(f.main, f.options).n, 2);
  // The same pid, another process: the entry is dead.
  f.session(process.pid, f.main, { procStart: "2" });
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  const register = JSON.parse(readFileSync(file, "utf8"));
  register.slots[2] = { pid: process.pid, procStart: "1", since: new Date().toISOString() };
  writeFileSync(file, JSON.stringify(register));
  assert.equal(stateOf(f, 2).state, "free");
});

test("the caller: the session that runs the command, a terminal, or nobody that can be watched", () => {
  const sessions = [{ pid: 42, sessionId: "abc", procStart: "7", name: "tab" }];
  assert.deepEqual(callerOf({ env: { CLAUDE_PID: "42" }, sessions }), { pid: 42, session: "abc", procStart: "7", name: "tab" });
  assert.equal(callerOf({ env: { CLAUDE_CODE_SESSION_ID: "abc" }, sessions, tty: false }).pid, 42);
  assert.deepEqual(callerOf({ env: {}, tty: true, parent: 5 }), { pid: 5 });
  assert.equal(callerOf({ env: {}, tty: false, parent: 5 }).pid, null, "the shell of one command is not a holder");
});

test("a stranger's folder, a copy on a branch touched just now and an unreadable register stop the hand-out; a deleted folder does not", () => {
  const f = fixture();
  write(f.base, "app-wt1/notes.txt", "mine\n");
  git(f.main, "worktree", "add", "-q", "-b", "by-hand", f.slot(2), "origin/main");
  let got = take(f.main, f.options);
  assert.deepEqual(got.states.map((s) => s.state), ["blocked", "taken"]);
  assert.match(got.states[1].why, /by nobody registered/);
  assert.equal(stateOf(f, 2, { now: Date.now() + 3 * HOUR }).state, "free");
  rmSync(f.slot(2), { recursive: true, force: true });
  got = take(f.main, f.options);
  assert.equal(got.n, 2);
  assert.ok(existsSync(join(got.path, "src", "app.js")));
  writeFileSync(join(f.main, ".git", "cs-worktree-pool.json"), "{ half");
  assert.throws(() => readRegister(f.main), /cannot be read/);
  const said = [];
  assert.equal(runPool("take", ["--repo", f.main], { ...f.options, warn: (l) => said.push(l) }), 2);
  assert.match(said[0], /no copy is handed out/);
});

test("without a declaration, or with \"pool\": false, nothing is handed out and the sentence says what to commit", () => {
  for (const [declaration, expected] of [[null, /declares no pool/], [{ pool: false }, /mechanism of its own/], [{ pool: { size: 0 } }, /nobody can read/]]) {
    const f = fixture(declaration);
    assert.throws(() => take(f.main, f.options), expected);
    assert.equal(git(f.main, "worktree", "list").split("\n").length, 1);
  }
});

// ── Setup ───────────────────────────────────────────────────────────────────

/** Setup as a newcomer runs it, with nothing of this machine in reach: no Claude, an empty home. */
async function setup(cwd, home, ...flags) {
  const server = createServer((_, res) => { res.setHeader("content-type", "application/json"); res.end("{}"); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const which = spawnSync(process.platform === "win32" ? "where.exe" : "which", ["git"], { encoding: "utf8" }).stdout.split(/\r?\n/)[0];
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  // On Windows git stays in its own folder, which holds no claude; elsewhere /usr/bin could.
  if (process.platform !== "win32" && !existsSync(join(bin, "git"))) symlinkSync(which, join(bin, "git"));
  const env = { PATH: process.platform === "win32" ? dirname(which) : bin, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), SystemRoot: process.env.SystemRoot || "", TEMP: tmpdir(), TMP: tmpdir() };
  const child = spawn(process.execPath, [join(HERE, "..", "..", "setup", "setup.mjs"), "0".repeat(64), "--endpoint", `http://127.0.0.1:${server.address().port}`, "--no-statusline", "--no-pane", ...flags], { cwd, env });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { out += d; });
  await new Promise((r) => child.on("close", r));
  server.close();
  return out;
}

test("setup fixes the number in a repository that starts, and touches no other", async () => {
  const declared = (dir) => (existsSync(join(dir, ".castalie", "worktrees.json")) ? readFileSync(join(dir, ".castalie", "worktrees.json"), "utf8") : null);
  const fresh = fixture(null);
  await setup(fresh.main, fresh.base, "--no-worktree-pool");
  assert.equal(declared(fresh.main), null);
  const out = await setup(fresh.main, fresh.base);
  assert.deepEqual(readPool(declared(fresh.main)), { size: 8, name: "{repo}-wt{n}" }, out);
  assert.match(out, /commit it to the default branch/);

  const own = fixture({ regenerable: ["bin"] });
  const copies = fixture(null);
  git(copies.main, "worktree", "add", "-q", "--detach", join(copies.base, "mine"), "origin/main");
  await Promise.all([setup(own.main, own.base), setup(copies.main, copies.base), setup(join(fresh.main, "src"), fresh.base)]);
  assert.equal(declared(own.main), '{"regenerable":["bin"]}', "a file already there is the team's choice");
  assert.equal(declared(copies.main), null, "a repository with copies has its own way to make them");
  assert.equal(declared(join(fresh.main, "src")), null);
});

// ── The sweep, in a repository that declares a pool ─────────────────────────

const LATER = Date.now() + 96 * HOUR;
const sweep = (f, extra = {}) => sweepRepo(f.main, { now: LATER, stateDir: join(f.base, "state"), configDir: f.configDir, ...extra });

test("the sweep removes an idle copy outside the pool made after the declaration, and no other", () => {
  const f = fixture();
  const add = (name) => { const p = join(f.base, name); git(f.main, "worktree", "add", "-q", "--detach", p, "origin/main"); return p; };
  const before = add("older");
  const since = join(f.main, ".git", "cs-worktree-pool.since");
  assert.equal(sweep(f, { now: Date.now() }).extras, 0);
  assert.ok(existsSync(since), "the first pass notes when the declaration was seen");
  // Made before and after, told apart without waiting: the older one a day back.
  const past = new Date(Date.now() - 24 * HOUR);
  utimesSync(join(gitDirOf(before), "commondir"), past, past);
  writeFileSync(since, new Date(Date.now() - HOUR).toISOString());
  const clean = add("clean"), work = add("work"), secret = add("secret"), open = add("open");
  write(clean, "bin/out.dll", "built\n");
  write(work, "draft.md", "new\n");
  write(secret, ".env", "KEY=1\n");
  f.session(process.pid, open);
  take(f.main, f.options);

  const dry = sweep(f, { dryRun: true });
  assert.equal(dry.extras, 1);
  assert.ok(existsSync(clean));
  const pass = sweep(f);
  assert.equal(pass.extras, 1);
  assert.match(pass.line, /1 copy outside the pool removed/);
  assert.ok(!existsSync(clean));
  for (const path of [before, work, secret, open, f.slot(1)]) assert.ok(existsSync(path), path);
  const why = Object.fromEntries(pass.copies.map((v) => [basename(v.path), v.reason]));
  assert.equal(why.older, "made before the pool was declared");
  assert.equal(why.work, "uncommitted changes");
  assert.match(why.secret, /\.env/);
  assert.equal(why.open, "a session is open in it");
  assert.match(pass.settings.find((s) => s.key.startsWith("pool:")).line, /4 working copies stand outside the pool of 2/);
});

test("without a declaration the sweep removes nothing more, and says once that copies pile up", () => {
  const f = fixture(null);
  const paths = Array.from({ length: 21 }, (_, i) => join(f.base, `topic-${i}`));
  for (const path of paths) git(f.main, "worktree", "add", "-q", "--no-checkout", "--detach", path, "origin/main");
  const pass = sweep(f);
  assert.equal(pass.removed + pass.extras, 0);
  for (const path of paths) assert.ok(existsSync(path));
  assert.match(pass.settings.find((s) => s.key === "pool:none").line, /21 working copies stand outside/);
  git(f.main, "worktree", "remove", "--force", paths[0]);
  assert.equal(sweep(f).settings.find((s) => s.key === "pool:none"), undefined, "twenty is not many");
});

// ── The guard ───────────────────────────────────────────────────────────────

test("a worktree add is read in the command, never in a text that mentions one", () => {
  const cwd = process.platform === "win32" ? "C:\\r" : "/r";
  const paths = (command, o) => worktreeAdds(command, cwd, o).map((a) => a.path && basename(a.path));
  assert.deepEqual(paths("git worktree add ../x"), ["x"]);
  assert.deepEqual(paths('cd sub && FOO=1 git -c a=b -C ".." worktree add -b feat/y --detach "../my copy" origin/main'), ["my copy"]);
  assert.deepEqual(paths("for i in 1 2; do git worktree add ../x-$i; done"), [null]);
  assert.deepEqual(paths("git.exe worktree add --reason why --lock ../z; git worktree add ../w"), ["z", "w"]);
  assert.deepEqual(paths("git worktree add \\\n  ../cont"), ["cont"]);
  assert.deepEqual(paths("Set-Location 'a'; & git worktree add `\n ..\\p", { powershell: true }), process.platform === "win32" ? ["p"] : ["..\\p"]);
  for (const quiet of [
    "git worktree list", "git worktree remove ../x", "echo git worktree add ../x", 'git commit -m "git worktree add ../x"',
    "git commit -F - <<'EOF'\ngit worktree add ../x\nEOF", "# git worktree add ../x", "grep -rn 'git worktree add' .", "git log --grep worktree add",
  ]) assert.deepEqual(paths(quiet), [], quiet);
  assert.deepEqual(paths("cat <<EOF > a\ntext\nEOF\ngit worktree add ../after"), ["after"]);
  assert.deepEqual(paths("git commit -m @'\ngit worktree add ../x\n'@", { powershell: true }), []);
  assert.equal(worktreeAdds("git -C '/d/My App' worktree add ../q", "C:\\r", { platform: "win32" })[0].dir.replace(/\\/g, "/").endsWith("d:/My App"), true);
});

test("the guard refuses a copy beyond the pool with the command to use, and is silent without a pool", () => {
  const guard = (cwd, tool_name, tool_input) => {
    const r = spawnSync(process.execPath, [join(HERE, "..", "hooks", "worktree-pool-guard.mjs")], { input: JSON.stringify({ cwd, tool_name, tool_input }), encoding: "utf8" });
    assert.equal(r.status, 0);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  const f = fixture();
  const denied = guard(f.main, "Bash", { command: "git worktree add ../topic" });
  assert.equal(denied.permissionDecision, "deny");
  assert.match(denied.permissionDecisionReason, /keeps 2 working copies[\s\S]*cs\.mjs" worktrees take --for/);
  assert.equal(guard(f.main, "PowerShell", { command: "git worktree add ../app-wt3" }).permissionDecision, "deny", "past the number");
  assert.equal(guard(f.main, "Bash", { command: "git worktree add --detach ../app-wt2 origin/main" }), null, "a copy of the pool");
  assert.match(guard(f.main, "Agent", { isolation: "worktree", prompt: "x" }).permissionDecisionReason, /without isolation/);
  assert.equal(guard(f.main, "Agent", { prompt: "x" }), null);
  assert.equal(guard(f.main, "EnterWorktree", { name: "x" }).permissionDecision, "deny");
  assert.equal(guard(f.main, "EnterWorktree", { path: f.slot(1) }), null);
  assert.equal(guard(f.main, "Workflow", { script: "agent('x', {isolation: 'worktree'})" }).permissionDecision, "deny");
  const free = fixture(null);
  assert.equal(guard(free.main, "Bash", { command: "git worktree add ../topic" }), null);
  assert.equal(guard(free.main, "Agent", { isolation: "worktree" }), null);
  assert.equal(guard(free.main, "Bash", { command: `git -C "${f.main}" worktree add ../topic` }).permissionDecision, "deny", "judged where it runs");
});
