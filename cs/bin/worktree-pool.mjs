// cs worktrees take | give-back | pool — a project keeps a fixed number of working copies, and hands them out.
//
// WHY THIS EXISTS. Two projects had each written their own pool of reusable copies, and a third had
// none: on 19 December 2026 it held 420 copies, 217 GB, on a disk with 2 GB left. The kit spoke of
// « the host's worktree pool » without giving one. Here it is, for any repository, on Windows, macOS
// and Linux.
//
// THE NUMBER IS DECLARED ONCE, in `.castalie/worktrees.json` on the default branch: `{ "pool": { "size": 8 } }`.
// Read there and nowhere else, so it is the same for every user and no branch raises it for itself.
//
// WHO HOLDS A COPY. Three facts, any one is enough:
//   - an entry in the register (`cs-worktree-pool.json`, in the `.git` folder every copy shares) whose
//     session is alive. `take` writes it under the session that asks: a sub-agent's copy is held by the
//     session that delegated it, and falls free when that session ends;
//   - a Claude Code session open in the copy, registered or not;
//   - work in it that exists nowhere else: a file not committed, a commit on no remote, a merge under way.
// The third outlives every session: that copy is given to nobody and never reset, until somebody
// pushes or drops what it holds.
//
// TWO TAKERS NEVER GET THE SAME COPY. The choice and the entry are made under one lock; the checkout,
// which can take minutes, comes after, on a copy already held. Nothing here ever passes `--force`: git
// refuses to lose what appeared in between, and a question git cannot answer keeps the copy.

import { existsSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stableCliPath } from "./agent-tasks.mjs";
import { poolOf, shown, slotNumber, slotPath } from "./worktree-settings.mjs";
import {
  containedIn, defaultRemoteBranch, git, gitDirOf, hasCommitsBeyond, inside, isAlive, knownConfigDirs, lastActivity,
  liveRemoteRefs, liveSessions, lockPid, mainCheckoutOf, operationIn, parseWorktrees, poolSeenAt, readJson, real,
  samePath, sessionOpenIn, takeFileLock,
} from "./worktree-sweep.mjs";

const HOUR = 3_600_000;
/** A copy on a branch that nobody registered is left alone this long after its last movement. */
export const RECENT_HOURS = 2;
/** A copy still registered but holding nothing, untouched this long, was forgotten: it is handed out last. */
export const FORGOTTEN_HOURS = 24;
export const REGISTER = "cs-worktree-pool.json";
const LOCK_STALE_MS = 10 * 60_000;

/** A refusal said in one sentence; `code` is the command's exit code. */
export class PoolError extends Error {
  constructor(message, code = 2) { super(message); this.code = code; }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const registerFile = (main) => join(main, ".git", REGISTER);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lastLine = (text) => text.split(/\r?\n/).filter(Boolean).pop() || "git refused";

/** The command a person or an agent types, spelled in full: `cs` is on nobody's PATH. */
export function command(args = "") {
  const cli = stableCliPath(fileURLToPath(new URL("./cs.mjs", import.meta.url)));
  return `node "${cli}" worktrees ${args}`.trim();
}

// ── The register ────────────────────────────────────────────────────────────

/** `{ slots: { "<n>": entry }, freed: { "<n>": ISO date } }`. */
export function readRegister(main) {
  const file = registerFile(main);
  const register = readJson(file, null);
  // Unreadable is not empty: read as « nobody holds anything », it would hand out every held copy.
  if (register === null && existsSync(file)) {
    throw new PoolError(`${file} cannot be read: no copy is handed out. Delete it once no session works in the pool.`);
  }
  return { slots: register?.slots || {}, freed: register?.freed || {} };
}

function writeRegister(main, register) {
  const file = registerFile(main);
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, JSON.stringify(register, null, 2), "utf8");
  // On Windows a reader that has the file open refuses the rename for an instant.
  for (let attempt = 0; ; attempt++) {
    try { renameSync(draft, file); return; }
    catch (error) { if (attempt >= 20) throw error; sleep(50); }
  }
}

/** Runs `change(register)` under the pool's lock, writes the register back and returns its answer. */
function withRegister(main, change, waitMs = 120_000) {
  const until = Date.now() + waitMs;
  for (;;) {
    const lock = takeFileLock(join(main, ".git", "cs-worktree-pool.lock"), LOCK_STALE_MS);
    if (lock) {
      try {
        const register = readRegister(main);
        const answer = change(register);
        // A lock lost meanwhile means somebody else is choosing: what was read may be stale, start again.
        if (lock.held()) { writeRegister(main, register); return answer; }
      } finally { lock.release(); }
    }
    if (Date.now() > until) throw new PoolError("another session has held the pool's register for two minutes: try again.");
    sleep(100 + Math.floor(Math.random() * 100));
  }
}

/**
 * Who is asking: the process named with `--pid`, else the Claude Code session this command runs in, else
 * the terminal it was typed in. With none of them (a script, another assistant) no process can be
 * watched, and the entry is held until it is given back or forgotten.
 */
export function callerOf({ env = process.env, sessions = [], pid = null, tty = !!process.stdin.isTTY, parent = process.ppid } = {}) {
  if (pid) return { pid };
  const session = env.CLAUDE_CODE_SESSION_ID || null;
  const own = Number(env.CLAUDE_PID) || null;
  const open = sessions.find((s) => s.pid === own) || (session && sessions.find((s) => s.sessionId === session)) || null;
  if (open) return { pid: open.pid, session: open.sessionId ?? session, procStart: open.procStart ?? null, name: open.name ?? null };
  if (own) return { pid: own, session };
  return tty ? { pid: parent } : { pid: null, session };
}

/** Whether the process an entry names is still the one that took the copy. */
function holderAlive(entry, sessions, alive) {
  if (!entry.pid) return true;   // nothing to watch: only `give-back`, or a day untouched, frees it
  if (!alive(entry.pid)) return false;
  // The same pid on another process: Claude Code's own file for that pid says when its process started.
  return !entry.procStart || sessions.some((s) => s.pid === entry.pid && s.procStart === entry.procStart);
}

// ── The state of one copy ───────────────────────────────────────────────────

/** What a copy holds that exists nowhere else, in words, or null. Unknown → held. */
export function unsavedWork(path, { defaultBranch, liveRefs }) {
  const gitDir = gitDirOf(path);
  if (!gitDir) return "git cannot read it";
  const operation = operationIn(gitDir);
  if (operation) return `an operation is in progress (${operation})`;
  const status = git(path, ["status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"], 120_000);
  if (!status.ok) return "git cannot read it";
  if (status.out) return `${plural(status.out.split(/\r?\n/).length, "file")} not committed`;
  if (!defaultBranch) {
    // No server to push to: a commit is safe once a branch holds it.
    const branches = git(path, ["for-each-ref", "--count=1", "--contains=HEAD", "refs/heads"]);
    return branches.ok && branches.out ? null : "commits on no branch";
  }
  if (containedIn(path, defaultBranch)) return null;
  if (liveRefs === null) return "commits that could not be checked against the server";
  return hasCommitsBeyond(path, liveRefs) ? "commits pushed nowhere" : null;
}

/**
 * The state of copy `n`: `absent` and `free` can be handed out, `forgotten` last of all; `taken`,
 * `work` and `blocked` cannot, and `why` says so to the person who waits.
 */
export function inspect(n, context) {
  const { main, pool, worktrees, register, sessions, alive, now } = context;
  const path = slotPath(main, pool, n);
  const known = worktrees.find((w) => samePath(w.path, path) || samePath(real(w.path), real(path))) || null;
  const answer = (state, why, extra = {}) => ({ n, path, state, why, branch: known?.branch || null, ...extra });
  const entry = register.slots[n] || null;
  const holder = entry && holderAlive(entry, sessions, alive) ? entry : null;
  const onDisk = existsSync(path);

  const open = onDisk ? sessionOpenIn(path, sessions) : null;
  if (open && holder?.pid !== open.pid) {
    return answer("taken", `session ${shown(open.name || open.sessionId)} is open in it (PID ${open.pid})`, { pid: open.pid });
  }

  if (holder) {
    const since = Date.parse(holder.since) || now;
    const touched = onDisk ? Math.max(since, lastActivity(path)) : since;
    const forgotten = !open && (now - touched) / HOUR >= FORGOTTEN_HOURS && onDisk && known && !unsavedWork(path, context);
    const who = [
      holder.for && `« ${shown(holder.for)} »`,
      holder.name || holder.session ? `session ${shown(holder.name || holder.session)}` : null,
      holder.pid ? `PID ${holder.pid}` : null,
    ].filter(Boolean).join(", ") || "taken outside a session";
    const when = new Date(since).toISOString().slice(0, 16).replace("T", " ");
    return answer(forgotten ? "forgotten" : "taken", `${who}, since ${when} UTC`, { pid: holder.pid });
  }

  if (!known) {
    if (!onDisk) return answer("absent", "not created yet");
    let names = ["?"];
    try { names = readdirSync(path); } catch { /* not a readable folder */ }
    return names.length
      ? answer("blocked", "a folder of that name is there, and it is not a copy of this repository")
      : answer("absent", "not created yet");
  }
  if (!onDisk) {
    // Its folder was deleted by hand. Only a commit no branch names would go with its registration.
    const safe = known.branch || git(main, ["for-each-ref", "--count=1", `--contains=${known.head}`]).out !== "";
    return safe && !known.locked
      ? answer("absent", "its folder was deleted", { registered: true })
      : answer("blocked", "its folder is gone and git still keeps something for it: see `git worktree list`");
  }
  if (known.locked) {
    const pid = lockPid(known.lockReason);
    if (pid === null || alive(pid)) return answer("blocked", `locked${known.lockReason ? ` (${shown(known.lockReason)})` : " by hand"}`);
  }
  const work = unsavedWork(path, context);
  if (work) return answer("work", work);
  const touched = lastActivity(path);
  const freed = Date.parse(register.freed[n]) || 0;
  if (known.branch && touched > freed && (now - touched) / HOUR < RECENT_HOURS) {
    return answer("taken", `touched ${Math.max(1, Math.round((now - touched) / 60_000))} min ago, by nobody registered`);
  }
  return answer("free", "free");
}

/** Everything `inspect` reads, gathered once. `network` asks the server which commits its branches hold. */
function contextOf(main, pool, { alive = isAlive, now = Date.now(), configDirs = knownConfigDirs(), network = true } = {}) {
  const defaultBranch = defaultRemoteBranch(main);
  const list = git(main, ["worktree", "list", "--porcelain"]);
  if (!list.ok) throw new PoolError("git worktree list did not answer: no copy is handed out.");
  return {
    main, pool, alive, now, defaultBranch, worktrees: parseWorktrees(list.out),
    liveRefs: network ? liveRemoteRefs(main, defaultBranch) : null, sessions: liveSessions(configDirs, alive),
  };
}

/** The main checkout and its pool, or the sentence that says why there is none. */
export function poolHere(dir) {
  const main = mainCheckoutOf(dir);
  if (!main) throw new PoolError(`${dir} is not in a git repository with a main checkout.`);
  const pool = poolOf(main, defaultRemoteBranch(main));
  if (pool?.invalid) throw new PoolError(`.castalie/worktrees.json declares a pool nobody can read: ${pool.invalid}.`);
  if (pool?.off) throw new PoolError(`${basename(main)} declares "pool": false: its copies are handed out by a mechanism of its own.`);
  if (!pool) throw new PoolError(`${basename(main)} declares no pool. Commit { "pool": { "size": 8 } } in .castalie/worktrees.json on its default branch to fix how many copies it keeps.`);
  return { main, pool };
}

// ── The table ───────────────────────────────────────────────────────────────

const WORDS = { free: "free", absent: "free", forgotten: "free", taken: "taken", work: "holds work", blocked: "blocked" };

export function table(states) {
  return states.map((s) => {
    const branch = s.branch ? ` · ${shown(s.branch)}` : "";
    const why = { free: "", forgotten: ` — untouched for a day, taken by ${s.why}` }[s.state] ?? ` — ${s.why}`;
    return `  ${String(s.n).padStart(2)}  ${WORDS[s.state].padEnd(10)}  ${basename(s.path)}${branch}${why}`;
  }).join("\n");
}

// ── take ────────────────────────────────────────────────────────────────────

/** Brings the default branch up to date; false when the server did not answer. */
function fetchDefault(main, defaultBranch) {
  if (!defaultBranch) return true;
  const [remote, ...rest] = defaultBranch.split("/");
  const branch = rest.join("/");
  for (let attempt = 0; attempt < 4; attempt++) {
    if (git(main, ["fetch", "--quiet", remote, branch], 300_000).ok) return true;
    // Two takers fetching at once: one loses the ref's lock, and the ref is up to date all the same.
    const head = git(main, ["ls-remote", remote, `refs/heads/${branch}`], 60_000);
    if (!head.ok) return false;
    if (head.out.split("\t")[0] === git(main, ["rev-parse", defaultBranch]).out) return true;
    sleep(300 * (attempt + 1));
  }
  return false;
}

/** Puts a copy this process has just reserved on `commit`. Returns git's refusal, or null. */
function prepare(main, slot, commit) {
  if (slot.state === "absent" && slot.registered) {
    const dropped = git(main, ["worktree", "remove", slot.path]);
    if (!dropped.ok) return lastLine(dropped.err);
  }
  const done = slot.state === "absent"
    ? git(main, ["worktree", "add", "--detach", slot.path, commit], 1_800_000)
    : git(slot.path, ["checkout", "--detach", commit], 1_800_000);
  if (!done.ok) return lastLine(done.err);
  return git(slot.path, ["rev-parse", "HEAD"]).out === commit ? null : "git left it on another commit";
}

/**
 * Takes a copy: `{ n, path, commit, size, online }`, or `{ full: true, states }` when none can be handed out.
 * `label` says what it is for, to whoever finds every copy taken.
 */
export function take(dir, { label = null, pid = null, env, tty, parent, ...options } = {}) {
  const { main, pool } = poolHere(dir);
  poolSeenAt(main, pool);
  const online = fetchDefault(main, defaultRemoteBranch(main));
  // The network is asked here, before any lock.
  const base = contextOf(main, pool, options);
  const caller = callerOf({ env, pid, tty, parent, sessions: base.sessions });
  const target = base.defaultBranch || "HEAD";
  const head = git(main, ["rev-parse", "--verify", `${target}^{commit}`]);
  if (!head.ok) throw new PoolError(`${target} names no commit here: nothing to put a copy on.`);

  const refused = new Map();
  for (;;) {
    const choice = withRegister(main, (register) => {
      // Read again under the lock: a copy may have been created, or a session opened, since.
      const context = { ...contextOf(main, pool, { ...options, network: false }), liveRefs: base.liveRefs, register };
      const states = [];
      const pick = (wanted) => states.find((s) => s.state === wanted && !refused.has(s.n));
      let slot = null;
      for (let n = 1; n <= pool.size && !slot; n++) {
        states.push(inspect(n, context));
        slot = pick("free");   // the first free one settles it: each further one costs git a scan
      }
      slot ??= pick("absent") ?? pick("forgotten") ?? null;
      if (!slot) return { states };
      register.slots[slot.n] = { ...caller, for: label, since: new Date().toISOString() };
      delete register.freed[slot.n];
      return { slot };
    });
    if (!choice.slot) {
      const states = choice.states.map((s) => (refused.has(s.n) ? { ...s, state: "blocked", why: refused.get(s.n) } : s));
      return { full: true, main, pool, states };
    }
    const { slot } = choice;
    const problem = prepare(main, slot, head.out);
    if (!problem) return { n: slot.n, path: slot.path, size: pool.size, commit: head.out, branch: base.defaultBranch, online };
    refused.set(slot.n, problem);
    withRegister(main, (register) => { delete register.slots[slot.n]; });
  }
}

// ── give-back ───────────────────────────────────────────────────────────────

/** The copy a number or a path names; without either, the one `dir` stands in. */
function slotNamed(main, pool, target, dir) {
  if (/^\d+$/.test(target || "")) {
    const n = Number(target);
    if (n >= 1 && n <= pool.size) return n;
    throw new PoolError(`the pool has ${plural(pool.size, "copy", "copies")}, numbered from 1: there is no ${target}.`);
  }
  const path = real(resolve(dir, target || "."));
  for (let n = 1; n <= pool.size; n++) {
    const slot = real(slotPath(main, pool, n));
    if (samePath(slot, path) || inside(path, slot)) return n;
  }
  throw new PoolError(`${path} is not a copy of the pool. Name one by its number.`);
}

/** Gives a copy back: on the default branch, free for the next. Refused while it holds work of its own. */
export function giveBack(dir, target, { pid = null, env, tty, parent, ...options } = {}) {
  const { main, pool } = poolHere(dir);
  const n = slotNamed(main, pool, target, dir);
  const path = slotPath(main, pool, n);
  const base = contextOf(main, pool, options);
  const caller = callerOf({ env, pid, tty, parent, sessions: base.sessions });
  return withRegister(main, (register) => {
    const entry = register.slots[n];
    if (entry?.pid && entry.pid !== caller.pid && holderAlive(entry, base.sessions, base.alive)) {
      throw new PoolError(`copy ${n} is held by ${shown(entry.name || entry.session || "another session")} (PID ${entry.pid}): that session gives it back, or frees it when it ends.`);
    }
    if (existsSync(path)) {
      if (!base.worktrees.some((w) => samePath(real(w.path), real(path)))) throw new PoolError(`${path} is not a copy of this repository.`);
      const work = unsavedWork(path, base);
      if (work) throw new PoolError(`copy ${n} stays held: ${work}. Commit and push it, or drop it, then give the copy back.`);
      const parked = git(path, ["checkout", "--detach", base.defaultBranch || "HEAD"], 1_800_000);
      if (!parked.ok) throw new PoolError(`copy ${n} stays held: ${lastLine(parked.err)}`);
    }
    delete register.slots[n];
    register.freed[n] = new Date().toISOString();
    return { n, path, size: pool.size };
  });
}

// ── pool ────────────────────────────────────────────────────────────────────

/** Every copy of the pool and the ones outside it. Decides nothing, writes nothing. */
export function poolState(dir, options = {}) {
  const { main, pool } = poolHere(dir);
  const context = { ...contextOf(main, pool, options), register: readRegister(main) };
  const states = [];
  for (let n = 1; n <= pool.size; n++) states.push(inspect(n, context));
  const [, ...linked] = context.worktrees;
  const outside = linked.filter((w) => !w.bare && !slotNumber(main, pool, w.path)).map((w) => w.path);
  return { main, pool, states, outside };
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function parse(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new PoolError(`${a} takes a value.`);
      return v;
    };
    if (a === "--for") args.label = value();
    else if (a === "--repo") args.repo = value();
    else if (a === "--pid") {
      args.pid = Number(value());
      if (!Number.isInteger(args.pid) || args.pid <= 0) throw new PoolError("--pid takes a process number.");
    } else if (a === "--json") args.json = true;
    else if (a.startsWith("--")) throw new PoolError(`unknown option ${a}.`);
    else args._.push(a);
  }
  return args;
}

/** `cs worktrees take|give-back|pool`: 0 done, 2 refused, 3 every copy taken. The path alone on stdout. */
export function runPool(name, argv, { log = console.log, warn = console.error, ...options } = {}) {
  try {
    const args = parse(argv);
    const dir = resolve(args.repo || process.cwd());
    if (name === "take") {
      const got = take(dir, { label: args.label, pid: args.pid, ...options });
      if (got.full) {
        if (args.json) log(JSON.stringify({ full: true, size: got.pool.size, copies: got.states }, null, 2));
        warn(`cs worktrees · ${basename(got.main)}: none of its ${plural(got.pool.size, "copy", "copies")} is free, and no other is created.\n${table(got.states)}\n`
          + `Push what one of them holds, then give it back: ${command("give-back <number>")}`);
        return 3;
      }
      log(args.json ? JSON.stringify(got, null, 2) : got.path);
      warn(`cs worktrees · copy ${got.n} of ${got.size}, on ${got.branch || "HEAD"} ${got.commit.slice(0, 9)}${got.online ? "" : " (the server did not answer: the last state known here)"}. `
        + `Create your branch in it. Once the work is pushed: ${command(`give-back ${got.n}`)}`);
      return 0;
    }
    if (name === "give-back") {
      const given = giveBack(dir, args._[0], { pid: args.pid, ...options });
      log(args.json ? JSON.stringify(given, null, 2) : `cs worktrees · copy ${given.n} of ${given.size} given back.`);
      return 0;
    }
    const state = poolState(dir, options);
    if (args.json) {
      log(JSON.stringify({ size: state.pool.size, copies: state.states, outside: state.outside }, null, 2));
      return 0;
    }
    const free = state.states.filter((s) => WORDS[s.state] === "free").length;
    log(`cs worktrees · ${basename(state.main)}: ${free} of ${plural(state.pool.size, "copy", "copies")} free.\n${table(state.states)}`);
    if (state.outside.length) {
      const named = state.outside.slice(0, 20).map((p) => `      ${relative(dirname(state.main), p) || p}`).join("\n");
      log(`  ${plural(state.outside.length, "copy", "copies")} outside the pool${state.outside.length > 20 ? ", the first 20" : ""}:\n${named}`);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof PoolError)) throw error;
    warn(`cs worktrees · ${error.message}`);
    return error.code;
  }
}
