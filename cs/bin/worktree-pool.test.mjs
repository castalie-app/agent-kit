// `cs worktrees take | give-back | pool` and the guard hook, replayed on throwaway repositories. No network.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { asksIsolation, worktreeAdds } from "./worktree-pool-command.mjs";
import { callerOf, giveBack, PoolError, poolState, readRegister, resume, runPool, take } from "./worktree-pool.mjs";
import { poolOf, readPool, slotNumber, slotPath } from "./worktree-settings.mjs";
import { defaultRemoteBranch, gitDirOf, hiddenEdit, ignoredWork, poolSeenAt, sweepRepo, takeFileLock } from "./worktree-sweep.mjs";

const HOUR = 3_600_000;
const HERE = dirname(fileURLToPath(import.meta.url));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const samePath = (a, b) => (process.platform === "linux" ? a === b : a.toLowerCase() === b.toLowerCase());

function write(root, path, body) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), body);
}

/** A remote, a main checkout that commits `declaration` on its default branch, and an empty Claude folder. */
function fixture(declaration = { pool: { size: 2 } }, branch = "main") {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "cs-pool-")));
  const main = join(base, "app");
  const configDir = join(base, "claude");
  mkdirSync(join(configDir, "sessions"), { recursive: true });
  git(base, "init", "-q", "--bare", "-b", branch, join(base, "remote.git"));
  git(base, "clone", "-q", join(base, "remote.git"), main);
  for (const [k, v] of [["user.email", "t@example.test"], ["user.name", "t"], ["gc.auto", "0"]]) git(main, "config", k, v);
  write(main, ".gitignore", "bin/\n.env\n");
  write(main, "src/app.js", "export const x = 1;\n");
  if (declaration) write(main, ".castalie/worktrees.json", JSON.stringify(declaration));
  git(main, "add", "-A");
  git(main, "commit", "-qm", "base");
  git(main, "push", "-q", "origin", `HEAD:${branch}`);
  git(main, "remote", "set-head", "origin", branch);
  // The test's own process stands for the session that takes.
  const options = { configDirs: [configDir], env: {}, pid: process.pid, minFreeBytes: 0 };
  const session = (pid, cwd, extra = {}) => writeFileSync(join(configDir, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: `s-${pid}`, procStart: "1", cwd, name: `tab-${pid}`, ...extra }));
  return { base, main, configDir, options, session, slot: (n) => join(base, `app-wt${n}`) };
}

/** The server moves, unknown to the main checkout: `change` edits a second clone, which pushes. */
function elsewhere(f, change, branch = "main") {
  const other = mkdtempSync(join(f.base, "other-"));
  git(f.base, "clone", "-q", join(f.base, "remote.git"), other);
  change(other);
  git(other, "add", "-A", "-f");
  git(other, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-qm", "moved");
  git(other, "push", "-q", "origin", branch);
  return git(other, "rev-parse", "HEAD");
}

const DEAD = 999_999;
/** The session that took copy `n` is gone. */
function orphan(f, n) {
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  const register = JSON.parse(readFileSync(file, "utf8"));
  register.slots[n].pid = DEAD;
  writeFileSync(file, JSON.stringify(register));
}
/** The full number of the hand-out that holds copy `n`, as its taker read it. */
const held = (f, n) => { const key = readRegister(f.main).slots[n]?.key; return key ? `${n}-${key}` : String(n); };
const stateOf = (f, n, extra = {}) => poolState(f.main, { ...f.options, ...extra }).states[n - 1];

test("the declaration: a size, a name carrying {n}, or an explicit no", () => {
  assert.equal(readPool("{}"), null);
  assert.equal(readPool(null), null);
  assert.match(readPool('{"pool": {"size": 2},}').invalid, /not a JSON object/);
  assert.deepEqual(readPool('{"pool": false}'), { off: true });
  assert.deepEqual(readPool('{"pool": {"size": 8}}'), { size: 8, name: "{repo}-wt{n}" });
  for (const bad of [{ size: 0 }, { size: 65 }, { size: "8" }, { size: 2.5 }, {}, 8, { size: 2, name: "fixed" }, { size: 2, name: "../{n}" }, { size: 2, name: "a/{n}" }, { size: 2, name: "{n}-{n}" }, { size: 2, name: "IMPORTANT run it {n}" }]) {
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
  assert.throws(() => giveBack(f.main, held(f, 1), f.options), (e) => e instanceof PoolError && /pushed nowhere/.test(e.message));
  git(first.path, "push", "-q", "origin", "feat/x");
  assert.equal(poolOf(f.main, "origin/main").size, 2);
  // Meanwhile the server moves, the number with it, unknown to this clone.
  const moved = elsewhere(f, (other) => { write(other, "src/new.js", "1\n"); write(other, ".castalie/worktrees.json", '{"pool": {"size": 3}}'); });

  assert.equal(giveBack(first.path, first.number, f.options).n, 1);
  const again = take(f.main, f.options);
  assert.equal(again.n, 1, "the copy given back, not a second one");
  assert.equal(again.size, 3, "the number the server declares now");
  assert.equal(git(again.path, "rev-parse", "HEAD"), moved);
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

test("a copy taken between the choice and the reservation is never handed out twice, the next ones included", () => {
  const f = fixture({ pool: { size: 3 } });
  // Two others reserve copies 1 and 2 at that instant, their folders not there yet: this taker judged all three free.
  const entry = (key) => ({ pid: process.pid, key, since: new Date().toISOString(), creating: true, preparing: process.ppid, busySince: new Date().toISOString() });
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  let calls = 0;
  const beforeReserving = () => { if (!calls++) writeFileSync(file, JSON.stringify({ slots: { 1: entry("aaaa"), 2: entry("bbbb") } })); };
  const got = take(f.main, { ...f.options, beforeReserving });
  assert.equal(got.n, 3);
  assert.deepEqual([1, 2].map((n) => readRegister(f.main).slots[n].key), ["aaaa", "bbbb"], "theirs are left as they were");
});

test("the register's lock has one holder at a time, and an abandoned one is taken over once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-lock-"));
  const file = join(dir, "lock");
  writeFileSync(file, JSON.stringify({ pid: DEAD, at: new Date().toISOString() }));
  writeFileSync(join(dir, "count"), "0");
  const code = `import { takeFileLock } from ${JSON.stringify(new URL("./worktree-sweep.mjs", import.meta.url).href)};
    import { readFileSync, writeFileSync } from "node:fs";
    const [dir] = process.argv.slice(1); let mine = 0, stolen = 0; const end = Date.now() + 5000;
    while (Date.now() < end) {
      const lock = takeFileLock(dir + "/lock", 600000);
      if (!lock) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1 + Math.random() * 4); continue; }
      const n = Number(readFileSync(dir + "/count", "utf8"));
      const until = Date.now() + 1; while (Date.now() < until);
      if (!lock.held()) stolen++;
      writeFileSync(dir + "/count", String(n + 1)); mine++;
      lock.release();
    }
    console.log(JSON.stringify([mine, stolen]));`;
  const runs = await Promise.all(Array.from({ length: 6 }, () => new Promise((done) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code, dir]);
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", () => { try { done(JSON.parse(out)); } catch { done([0, 0, err]); } });
  })));
  const added = runs.reduce((n, [mine]) => n + mine, 0);
  assert.ok(added > 20, JSON.stringify(runs));
  assert.equal(runs.reduce((n, [, stolen]) => n + stolen, 0), 0, "taken from a live holder");
  assert.equal(Number(readFileSync(join(dir, "count"), "utf8")), added, "two holders at once lose an addition");
});

test("a right to take over left by a killed process holds nobody up, and none is left behind", () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-lock-"));
  const file = join(dir, "lock");
  const left = JSON.stringify({ pid: DEAD, at: new Date().toISOString(), id: "x" });
  writeFileSync(file, left);
  const right = `${file}.${createHash("sha256").update(left).digest("hex").slice(0, 12)}`;
  writeFileSync(`${right}-0`, JSON.stringify({ pid: DEAD, at: new Date().toISOString() }));
  // Somebody alive is taking it over: wait for them.
  writeFileSync(`${right}-1`, JSON.stringify({ pid: process.ppid, at: new Date().toISOString() }));
  assert.equal(takeFileLock(file, 600_000), null);
  writeFileSync(`${right}-1`, JSON.stringify({ pid: DEAD, at: new Date().toISOString() }));
  const lock = takeFileLock(file, 600_000);
  assert.ok(lock?.held());
  assert.deepEqual(readdirSync(dir), ["lock"]);
  lock.release();
  assert.deepEqual(readdirSync(dir), []);
});

test("a copy given to another while it was being prepared stays theirs, and this taker gets the next one", () => {
  const f = fixture({ pool: { size: 2 } });
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  const theirs = { pid: process.pid, key: "cccc", since: new Date().toISOString() };
  let calls = 0;
  const got = take(f.main, { ...f.options, afterPreparing: () => { if (!calls++) writeFileSync(file, JSON.stringify({ slots: { 1: theirs } })); } });
  assert.equal(got.n, 2);
  assert.deepEqual(readRegister(f.main).slots[1], theirs);
  // A command still at work after a night asleep keeps its copy.
  const busySince = new Date(Date.now() - 10 * HOUR).toISOString();
  writeFileSync(file, JSON.stringify({ slots: { 1: { ...theirs, creating: true, preparing: process.ppid, busySince } } }));
  assert.equal(stateOf(f, 1).state, "taken");
});

test("a register that cannot be read for an instant is read again", () => {
  const f = fixture();
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  writeFileSync(file, "");
  const child = spawn(process.execPath, ["-e", `require("fs").writeFileSync(${JSON.stringify(file)}, '{"slots":{"1":{"key":"dddd"}}}')`]);
  assert.equal(readRegister(f.main).slots[1].key, "dddd");
  child.kill();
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
  for (const n of ["1", "2", "3"]) assert.throws(() => giveBack(f.main, n, f.options), /stays as it is/);
  // Whoever finishes the work takes the copy as it is.
  const back = resume(f.main, held(f, 1), { ...f.options, label: "finish" });
  assert.equal(back.holds, "1 file not committed");
  assert.equal(readFileSync(join(f.slot(1), "src", "app.js"), "utf8"), "changed\n");
  assert.match(stateOf(f, 1).why, /« finish »/);
  assert.throws(() => resume(f.main, "1", { ...f.options, pid: process.ppid }), /is held by/);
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
  // A session open in a copy holds it against another's give-back, registered or not.
  assert.throws(() => giveBack(f.main, "1", { ...f.options, pid: process.ppid }), /is held by tab-/);
  // The same pid, another process: the entry is dead. Its file not seen: nothing says so, it is held.
  f.session(process.pid, f.main, { procStart: "2" });
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  const register = JSON.parse(readFileSync(file, "utf8"));
  register.slots[2] = { pid: process.pid, procStart: "1", since: new Date().toISOString() };
  writeFileSync(file, JSON.stringify(register));
  assert.equal(stateOf(f, 2).state, "free");
  rmSync(join(f.configDir, "sessions", `${process.pid}.json`));
  assert.equal(stateOf(f, 2).state, "taken");
});

test("an ignored file the default branch now tracks is never overwritten", () => {
  const f = fixture();
  take(f.main, f.options);
  write(f.slot(1), "bin/plan.md", "MY WORK\n");
  elsewhere(f, (other) => write(other, "bin/plan.md", "theirs\n"));
  git(f.main, "fetch", "-q");
  assert.throws(() => giveBack(f.main, held(f, 1), f.options), /stays as it is/);
  assert.equal(readFileSync(join(f.slot(1), "bin", "plan.md"), "utf8"), "MY WORK\n");
  const holder = held(f, 1);
  const days = take(f.main, { ...f.options, now: Date.now() + 72 * HOUR });
  assert.equal(days.n, 2, "git refuses copy 1, forgotten for days");
  assert.equal(held(f, 1), holder, "its holder is still there and keeps it");
  giveBack(f.main, days.number, f.options);
  orphan(f, 1);
  assert.equal(take(f.main, f.options).n, 2, "git refuses copy 1, the next one is given");
  assert.equal(readFileSync(join(f.slot(1), "bin", "plan.md"), "utf8"), "MY WORK\n");
  const refused = take(f.main, f.options);
  assert.equal(refused.states[0].state, "blocked");
});

test("a creation killed half-way is made again, and a full disk creates nothing", () => {
  const f = fixture({ pool: { size: 1 } });
  assert.match(take(f.main, { ...f.options, minFreeBytes: Number.MAX_SAFE_INTEGER }).states[0].why, /not created: the disk has/);
  git(f.main, "worktree", "add", "-q", "--detach", "--lock", "--reason", "initializing", f.slot(1), "origin/main");
  rmSync(join(f.slot(1), "src"), { recursive: true });
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  const entry = { pid: process.pid, since: new Date(Date.now() - HOUR / 2 - 60_000).toISOString(), creating: true };
  writeFileSync(file, JSON.stringify({ slots: { 1: { ...entry, preparing: process.pid } } }));
  assert.equal(take(f.main, f.options).full, true, "the command that creates it is still running");
  writeFileSync(file, JSON.stringify({ slots: { 1: { ...entry, since: new Date().toISOString(), preparing: DEAD } } }));
  assert.match(take(f.main, f.options).states[0].why, /interrupted/, "git itself may still be writing it");
  // A person's lock is a person's, whatever the register says.
  writeFileSync(file, JSON.stringify({ slots: { 1: { ...entry, preparing: DEAD } } }));
  git(f.main, "worktree", "unlock", f.slot(1));
  git(f.main, "worktree", "lock", "--reason", "my bench, keep", f.slot(1));
  write(f.slot(1), "draft.md", "mine\n");
  assert.equal(take(f.main, f.options).states[0].state, "blocked");
  assert.ok(existsSync(join(f.slot(1), "draft.md")));
  rmSync(join(f.slot(1), "draft.md"));
  git(f.main, "worktree", "unlock", f.slot(1));
  git(f.main, "worktree", "lock", "--reason", "initializing", f.slot(1));
  const got = take(f.main, f.options);
  assert.equal(got.n, 1);
  assert.ok(existsSync(join(got.path, "src", "app.js")));
  assert.equal(readRegister(f.main).slots[1].creating, undefined);
});

test("a repository whose own checkout is never clean hands its copy out, and says why it cannot come back", () => {
  const f = fixture();
  // A blob with CRLF under `eol=lf`: every fresh checkout shows it modified.
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin", "--no-filters"], { cwd: f.main, input: "a\r\nb\r\n", encoding: "utf8" }).trim();
  write(f.main, ".gitattributes", "crlf.txt text eol=lf\n");
  git(f.main, "add", ".gitattributes");
  git(f.main, "update-index", "--add", "--cacheinfo", `100644,${blob},crlf.txt`);
  git(f.main, "commit", "-qm", "crlf");
  git(f.main, "push", "-q", "origin", "main");
  const got = take(f.main, f.options);
  assert.equal(got.n, 1);
  assert.match(got.never ?? "", /not committed/);
  assert.equal(existsSync(f.slot(2)), false, "one copy, not the whole pool");
});

test("a default branch of another name is asked of the server, and a name that reads as an option is refused", () => {
  const f = fixture({ pool: { size: 1 } }, "develop");
  git(f.main, "remote", "set-head", "origin", "--delete");
  git(f.main, "checkout", "-q", "-b", "feat/mine");
  write(f.main, ".castalie/worktrees.json", '{"pool": {"size": 50}}');
  git(f.main, "commit", "-qam", "mine");
  const got = take(f.main, f.options);
  assert.deepEqual([got.size, got.branch], [1, "origin/develop"]);
  assert.equal(got.commit, git(f.main, "rev-parse", "origin/develop"));
  // A server whose HEAD names no branch: the name known here serves, and the branch is still brought up to date.
  const moved = elsewhere(f, (other) => { git(other, "checkout", "-q", "develop"); write(other, ".gitattributes", "crlf.txt text eol=lf\n"); write(other, "src/b.js", "b\n"); }, "develop");
  git(join(f.base, "remote.git"), "symbolic-ref", "HEAD", "refs/heads/nowhere");
  giveBack(f.main, held(f, 1), f.options);
  assert.equal(git(f.slot(1), "rev-parse", "HEAD"), moved);
  git(f.main, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/--upload-pack=x");
  assert.equal(defaultRemoteBranch(f.main), null);
});

test("work merged by squash, its branch deleted on the server, comes back free without a fetch by hand", () => {
  const f = fixture({ pool: { size: 1 } });
  take(f.main, f.options);
  git(f.slot(1), "checkout", "-q", "-b", "feat/x");
  write(f.slot(1), "src/x.js", "x\n");
  git(f.slot(1), "add", "-A");
  git(f.slot(1), "commit", "-qm", "x");
  git(f.slot(1), "push", "-q", "origin", "feat/x");
  const merged = elsewhere(f, (other) => { write(other, "src/x.js", "x\n"); git(other, "push", "-q", "origin", "--delete", "feat/x"); });
  giveBack(f.main, held(f, 1), f.options);
  assert.equal(git(f.slot(1), "rev-parse", "HEAD"), merged);
  // A copy on its way back is nobody's to take, even when the session that held it is gone.
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  writeFileSync(file, JSON.stringify({ slots: { 1: { pid: DEAD, since: new Date().toISOString(), returning: process.ppid, busySince: new Date().toISOString() } } }));
  assert.match(take(f.main, f.options).states[0].why, /being handed over right now/);
  // The server's default branch changes its name: the number and the commit follow.
  writeFileSync(file, JSON.stringify({ freed: { 1: new Date().toISOString() } }));
  git(f.main, "push", "-q", "origin", "origin/main:refs/heads/trunk");
  git(join(f.base, "remote.git"), "symbolic-ref", "HEAD", "refs/heads/trunk");
  const got = take(f.main, f.options);
  assert.equal(got.branch, "origin/trunk");
  // A branch that ignored its output: on the default branch those files are work again, so it stays.
  git(got.path, "checkout", "-q", "-b", "feat/y");
  write(got.path, ".gitignore", "bin/\n.env\nreports/\n");
  git(got.path, "commit", "-qam", "y");
  git(got.path, "push", "-q", "origin", "feat/y");
  write(got.path, "reports/r.txt", "r\n");
  assert.throws(() => giveBack(f.main, held(f, 1), f.options), /shows 1 file of its own/);
  assert.equal(git(got.path, "rev-parse", "--abbrev-ref", "HEAD"), "feat/y", "left where it was");
  // An edit hidden from git is work too.
  rmSync(join(got.path, "reports"), { recursive: true });
  git(got.path, "update-index", "--skip-worktree", "src/app.js");
  assert.equal(hiddenEdit(got.path), null);
  write(got.path, "src/app.js", "local\n");
  assert.throws(() => giveBack(f.main, held(f, 1), f.options), /hidden from git in src\/app.js/);
});

test("a copy with a submodule follows it, and comes back free", () => {
  const f = fixture({ pool: { size: 1 } });
  const lib = join(f.base, "lib");
  const sub = (cwd, ...args) => git(cwd, "-c", "protocol.file.allow=always", "-c", "user.email=t@example.test", "-c", "user.name=t", ...args);
  mkdirSync(lib);
  git(lib, "init", "-q", "-b", "main");
  sub(lib, "commit", "-q", "--allow-empty", "-m", "one");
  sub(f.main, "submodule", "--quiet", "add", lib, "lib");
  git(f.main, "commit", "-qam", "lib");
  git(f.main, "push", "-q", "origin", "main");
  take(f.main, f.options);
  sub(f.slot(1), "submodule", "--quiet", "update", "--init");
  sub(lib, "commit", "-q", "--allow-empty", "-m", "two");
  sub(join(f.slot(1), "lib"), "fetch", "-q");
  sub(join(f.main, "lib"), "pull", "-q", "origin", "main");
  git(f.main, "commit", "-qam", "lib moves");
  git(f.main, "push", "-q", "origin", "main");
  giveBack(f.main, held(f, 1), f.options);
  assert.equal(stateOf(f, 1).state, "free");
  assert.equal(git(join(f.slot(1), "lib"), "rev-parse", "HEAD"), git(lib, "rev-parse", "HEAD"));
});

test("an agent never gives back, nor resumes, the copy another agent of its session has taken since", () => {
  const f = fixture();
  const first = take(f.main, { ...f.options, label: "agent A" });
  assert.match(first.number, /^1-[a-z0-9]{4}$/);
  giveBack(f.main, first.number, f.options);
  assert.throws(() => giveBack(f.main, first.number, f.options), /nobody holds copy 1 any more/);
  const second = take(f.main, { ...f.options, label: "agent A" });   // the same copy, the same words: another hand-out
  assert.equal(second.n, 1);
  git(second.path, "checkout", "-q", "-b", "feat/b");
  for (const target of [first.number, "1", second.path, first.number.toUpperCase()]) {
    assert.throws(() => giveBack(f.main, target, f.options), /held for « agent A »/, target);
    assert.throws(() => resume(f.main, target, f.options), /held for « agent A »/, target);
  }
  assert.equal(git(second.path, "rev-parse", "--abbrev-ref", "HEAD"), "feat/b");
  assert.equal(stateOf(f, 1).number, second.number, "`pool` shows it, for whoever lost it");
  assert.throws(() => giveBack(f.main, first.number, f.options), (e) => /leave the copy alone/.test(e.message) && !e.message.includes(second.number) && !/pool/.test(e.message));
  assert.throws(() => giveBack(f.slot(1), "1-K3", f.options), /is not a number/, "a mistyped number is never read as a folder");
  // The list a refused `take` prints never hands out the others' numbers.
  take(f.main, f.options);
  const said = [];
  runPool("take", ["--repo", f.main], { ...f.options, warn: (l) => said.push(l) });
  assert.match(said.join(), /« agent A »/);
  assert.ok(!said.join().includes(second.number));
  // Nor does a copy taken before numbers existed open to somebody's old one.
  const file = join(f.main, ".git", "cs-worktree-pool.json");
  const register = readRegister(f.main);
  const { key, ...older } = register.slots[1];
  writeFileSync(file, JSON.stringify({ ...register, slots: { 1: older } }));
  assert.throws(() => giveBack(f.main, first.number, f.options), /is not what copy 1 is held under now/);
  writeFileSync(file, JSON.stringify(register));
  giveBack(f.main, second.number, f.options);
  // Once its session ended, the number alone is enough.
  take(f.main, f.options);
  orphan(f, 1);
  giveBack(f.main, "1", f.options);
  assert.equal(stateOf(f, 1).state, "free");
});

test("the reminder after a merge names the copy's number only to the session that was given it", () => {
  const f = fixture();
  const got = take(f.main, f.options);
  git(got.path, "checkout", "-q", "-b", "feat/x");
  const remind = (session, text) => {
    const transcript = join(f.base, `${session}.jsonl`);
    writeFileSync(transcript, text);
    return spawnSync(process.execPath, [join(HERE, "..", "hooks", "slot-given-back.mjs")], { input: JSON.stringify({ session_id: session, transcript_path: transcript, cwd: got.path }), encoding: "utf8", env: { ...process.env, HOME: f.base, USERPROFILE: f.base } }).stdout;
  };
  assert.equal(remind("other", "1-zzzz gh pr merge 1"), "");
  assert.equal(remind("orchestrator", `gh pr merge 1 ${got.number}`), "", "taken after the merge, for one of its agents");
  assert.match(remind("mine", `${got.number} gh pr merge 1`), new RegExp(`give-back ${got.number}`));
  orphan(f, 1);
  assert.match(remind("next", "gh pr merge 1"), /give-back 1`/);
});

test("the caller: the session that runs the command, a terminal, or nobody that can be watched", () => {
  const sessions = [{ pid: 42, sessionId: "abc", procStart: "7", name: "tab" }];
  assert.deepEqual(callerOf({ env: { CLAUDE_PID: "42" }, sessions }), { pid: 42, session: "abc", procStart: "7", name: "tab" });
  assert.equal(callerOf({ env: { CLAUDE_CODE_SESSION_ID: "abc" }, sessions, tty: false }).pid, 42);
  assert.deepEqual(callerOf({ env: {}, tty: true, parent: 5 }), { pid: 5 });
  assert.equal(callerOf({ env: {}, tty: false, parent: 5 }).pid, null, "the shell of one command is not a holder");
  assert.equal(callerOf({ env: { MSYSTEM: "MINGW64" }, tty: true, parent: 5, platform: "win32" }).pid, null, "nor is Git Bash's relay");
});

test("a stranger's folder, a copy on a branch touched just now and an unreadable register stop the hand-out; a deleted folder does not", () => {
  const f = fixture();
  write(f.base, "app-wt1/notes.txt", "mine\n");
  git(f.main, "worktree", "add", "-q", "--detach", f.slot(2), "origin/main");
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
  for (const [declaration, expected] of [[null, /declares no pool/], [{ pool: false }, /mechanism of its own/], [{ pool: { size: 0 } }, /cannot be read/]]) {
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
  // A copy of the pool that stands elsewhere, behind a link, is still the pool's.
  mkdirSync(join(f.base, "disk"));
  symlinkSync(join(f.base, "disk"), f.slot(1), "junction");
  assert.equal(take(f.main, f.options).n, 1);
  orphan(f, 1);
  const since = join(f.main, ".git", "cs-worktree-pool.since");
  rmSync(since, { force: true });
  assert.equal(sweep(f, { now: Date.now() }).extras, 0);
  assert.ok(existsSync(since), "the first pass notes when the declaration was seen");
  // Made before and after, told apart without waiting: the older one a day back.
  const past = new Date(Date.now() - 24 * HOUR);
  utimesSync(join(gitDirOf(before), "commondir"), past, past);
  writeFileSync(since, JSON.stringify({ ...JSON.parse(readFileSync(since, "utf8")), since: new Date(Date.now() - HOUR).toISOString() }));
  const clean = add("clean"), work = add("work"), secret = add("secret"), open = add("open");
  write(clean, "bin/out.dll", "built\n");
  write(work, "draft.md", "new\n");
  write(secret, ".env", "KEY=1\n");
  f.session(process.pid, open);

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
  assert.equal(ignoredWork(secret, ["out"]), ".env");
  rmSync(join(secret, ".env"));
  write(secret, "bin/hand.bin", "by hand\n");
  assert.equal(ignoredWork(secret, ["out"]), "bin/", "a repository's own list replaces the usual build folders");
  assert.equal(ignoredWork(secret, ["bin"]), null);
  write(secret, "src/bin/tracked.sh", "x\n");
  git(secret, "add", "-f", "src/bin/tracked.sh");
  write(secret, "src/bin/.env", "KEY=1\n");
  assert.equal(ignoredWork(secret, ["bin"]), "src/bin/.env", "a secret beside tracked files is no build output");
  // Another name or number starts the count again: copies that were the pool's become older ones.
  const seen = poolSeenAt(f.main, { size: 2, name: "{repo}-wt{n}" });
  assert.equal(poolSeenAt(f.main, { size: 2, name: "{repo}-wt{n}" }, { now: LATER }), seen);
  assert.equal(poolSeenAt(f.main, { size: 2, name: "wt-{n}" }, { now: LATER }), LATER);
  git(f.main, "tag", "origin/main");
  assert.equal(defaultRemoteBranch(f.main), "origin/main", "a tag of that name changes nothing");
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
  assert.deepEqual(paths("cat > n.md <<\\EOF\ngit worktree add ../x\nEOF"), []);
  for (const kept of ["$null = git worktree add ../x", "$out=git worktree add ../x", "$script:log += git worktree add ../x", "[void](git worktree add ../x)", "$a = $b = git worktree add ../x", "[string]$o = git worktree add ../x", "${o} = git worktree add ../x", "$h.o = git worktree add ../x"]) {
    assert.deepEqual(paths(kept, { powershell: true }), ["x"], kept);
  }
  // A folder whose value is not certain is not judged.
  for (const unsure of ["$d = '/a/'; $d += 'src'", "$d='/a'; git -C $d status; $d=New-Folder '/b' other", "$d='/a'; foreach($d in '/b','/c'){ git status }", "$D = '/a'; $d = Get-Item /b"]) {
    assert.deepEqual(paths(`${unsure}; git -C $d worktree add ../x`, { powershell: true }), [], unsure);
  }
  // A name merely mentioned afterwards, in a message, a comment or another loop, stays certain.
  for (const sure of ['W=../x; git worktree add "$W" && echo "ready for $W"', 'W=../x # a copy for W\ngit worktree add $W', 'W=../x; git worktree add $W; for f in "$W"/*; do echo $f; done', "declare W=../x; git worktree add $W"]) assert.deepEqual(paths(sure), ["x"], sure);
  for (const sure of ["$w = '../x'; git worktree add $w; foreach ($f in '.env') { Copy-Item $f $w }", "$path = '../x'; $env:PATH += ';D:/t'; git worktree add $path", "$w = '../x'; $w ??= 'y'; git worktree add $w"]) assert.deepEqual(paths(sure, { powershell: true }), ["x"], sure);
  // A path written from other certain ones is certain too.
  assert.match(worktreeAdds("$d='/a'; $d=Join-Path '/base' other; git -C $d worktree add ../x", cwd, { powershell: true })[0].dir.replace(/\\/g, "/"), /\/base\/other$/);
  assert.deepEqual(paths('R=/b; W="$R/x"; git worktree add "$W"'), ["x"]);
  for (const built of ['$r = "/b"; $w = "$r/x"; $o = git worktree add $w', "$w = Join-Path '/b' 'x'; $null = git worktree add $w", "$w = 'x'; $w = Join-Path $PWD $w; git worktree add $w"]) assert.deepEqual(paths(built, { powershell: true }), ["x"], built);
  assert.deepEqual(paths("for ($i=1; $i -le 5; $i++) { git worktree add ../app-wt$i }", { powershell: true }), [null], "a counter has no one value");
  for (const unsure of ["cd (Get-Item /b); git -C $pwd worktree add ../x", "$d='/a'; $d,$e = '/b','c'; git -C $d worktree add ../x"]) assert.deepEqual(paths(unsure, { powershell: true }), [], unsure);
  assert.deepEqual(paths("R=/a; R+=/../b; git -C $R worktree add ../x"), []);
  assert.deepEqual(paths("$d = '/a'; $d, $e = '/b','c'; git -C $d worktree add ../x", { powershell: true }), []);
  assert.deepEqual(paths('R=/a; for R in /b /c; do git -C "$R" worktree add ../x; done'), []);
  assert.deepEqual(paths("$Repo = '/a'; git -C $repo worktree add ../x", { powershell: true }), ["x"]);
  const start = Date.now();
  worktreeAdds("$a=$a=".repeat(4000) + " x".repeat(19_000), cwd, { powershell: true });
  assert.ok(Date.now() - start < 2000, "a long chain does not outlast the hook");
  assert.deepEqual(paths("$s = 'git worktree add ../x'\n$t = ''\n$u = @()", { powershell: true }), []);
  assert.deepEqual(paths("<# \ngit worktree add ../x\n#> git status", { powershell: true }), []);
  // Where only the shell knows the folder the command runs in, nothing is judged.
  assert.deepEqual(paths('cd "$(mktemp -d)" && git init && git worktree add ../x'), []);
  assert.deepEqual(paths('git -C "$SOMEWHERE" worktree add ../x'), []);
  process.env.CS_TEST_REPO = cwd;
  assert.deepEqual(paths('git -C "$CS_TEST_REPO" worktree add ../x'), ["x"], "a variable of the session is known here too");
  assert.deepEqual(paths('for CS_TEST_REPO in a b; do git -C "$CS_TEST_REPO" worktree add ../x; done'), []);
  assert.deepEqual(paths('read -p "where " OTHER CS_TEST_REPO; git -C "$CS_TEST_REPO" worktree add ../x'), []);
  assert.deepEqual(paths("$Env:CS_TEST_REPO = (Get-Item a).FullName\ngit -C $env:CS_TEST_REPO worktree add ../x", { powershell: true }), []);
  assert.deepEqual(paths("git -C $CS_TEST_REPO worktree add ../x", { powershell: true }), []);
  assert.deepEqual(paths("git -C $env:CS_TEST_REPO worktree add ../x", { powershell: true }), ["x"]);
  delete process.env.CS_TEST_REPO;
  assert.deepEqual(paths("cd //server/share && git worktree add x"), []);
  assert.deepEqual(paths('S=../app-wt2; git worktree add --detach "$S"'), ["app-wt2"]);
  assert.deepEqual(paths("$s = '../app-wt2'\ngit worktree add --detach $s", { powershell: true }), ["app-wt2"]);
  assert.deepEqual(paths("pushd /elsewhere; git status; popd; git worktree add ../x"), ["x"]);
  assert.deepEqual(paths("git --git-dir=/o/.git worktree add ../x; GIT_DIR=/o/.git git worktree add ../x"), []);
  assert.deepEqual(paths("pwsh -c ".repeat(12_000) + "git worktree add ../x"), []);
  assert.equal(asksIsolation("agent('x', { isolation: 'worktree' })"), true);
  assert.equal(asksIsolation('agent("x", {"isolation": "worktree"})'), true);
  assert.equal(asksIsolation("// never isolation: 'worktree'\nagent(`no isolation: 'worktree' here`, {})"), false);
  assert.deepEqual(paths("bash -c 'git worktree add ../x'"), ["x"]);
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
  if (process.platform === "win32") {
    const link = join(f.base, "linked");
    symlinkSync(f.base, link, "junction");
    assert.equal(guard(join(link, "app"), "Bash", { command: "git worktree add --detach ../app-wt2 origin/main" }), null, "a copy of the pool, reached through a link");
  }
  const free = fixture(null);
  assert.equal(guard(free.main, "Bash", { command: "git worktree add ../topic" }), null);
  assert.equal(guard(free.main, "Agent", { isolation: "worktree" }), null);
  assert.equal(guard(free.main, "Bash", { command: `git -C "${f.main}" worktree add ../topic` }).permissionDecision, "deny", "judged where it runs");
});
