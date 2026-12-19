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
// pushes or drops what it holds (`take --resume <n>` takes it as it was left). The first has one
// limit: an entry whose copy holds nothing, where nobody moved for a day and no session is open, was
// forgotten, and the copy is handed out when no other is left.
//
// EACH HAND-OUT HAS ITS OWN NUMBER, `3-k3f9`: the copy, then a key drawn for this one. All the agents of a
// session share its process, so « held by my session » does not say by whom: an agent that gave copy 3
// back could give it back again, under the one that took it since. While a copy is held, the key is asked.
//
// TWO TAKERS NEVER GET THE SAME COPY. The entry is written under one lock, on a copy checked again
// under it; git's scans and checkouts, which can take minutes, run outside, the checkout on a copy
// already held. Git is never told to overwrite: a file in the way, an ignored one included, makes it
// refuse, and a question it cannot answer keeps the copy.

import { randomInt } from "node:crypto";
import { existsSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stableCliPath } from "./agent-tasks.mjs";
import { shown, slotNumber, slotPath } from "./worktree-settings.mjs";
import {
  containedIn, declaredPool, defaultRemoteBranch, diskOf, formatBytes, git, gitDirOf, hasCommitsBeyond, hiddenEdit, inside, isAlive,
  knownConfigDirs, lastActivity, liveRemoteRefs, liveSessions, lockPid, mainCheckoutOf, mtime, operationIn, parseWorktrees,
  poolSeenAt, readJson, real, rememberConfigDir, samePath, sessionOpenIn, takeFileLock,
} from "./worktree-sweep.mjs";

const HOUR = 3_600_000;
/** A copy nobody took through the pool is left alone this long after its last movement: somebody may be in it. */
export const RECENT_HOURS = 2;
/** A copy still registered but holding nothing, untouched this long, was forgotten: it is handed out last. */
export const FORGOTTEN_HOURS = 24;
export const REGISTER = "cs-worktree-pool.json";
const LOCK_STALE_MS = 10 * 60_000;
/** A creation that was cut short is left alone this long: git may still be writing it, its command gone. */
export const CREATION_MINUTES = 30;
/** No copy is created with less than this left on the disk. */
export const MIN_FREE_BYTES = 5 * 1024 ** 3;

/** A refusal said in one sentence; `code` is the command's exit code. */
export class PoolError extends Error {
  constructor(message, code = 2) { super(message); this.code = code; }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const registerFile = (main) => join(main, ".git", REGISTER);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Git's last word, cleaned: it can quote a file name from the repository. */
const lastLine = (text) => shown(text.split(/\r?\n/).filter((l) => /\p{L}/u.test(l)).pop() || "git refused", 160);
/** The last time git moved something in a copy: a checkout, a commit, an add. */
const gitActivity = (path) => { const dir = gitDirOf(path); return dir ? Math.max(...["HEAD", "index", "logs/HEAD"].map((f) => mtime(join(dir, f)))) : 0; };

/** The command a person or an agent types, spelled in full: `cs` is on nobody's PATH. */
export function command(args = "") {
  const cli = stableCliPath(fileURLToPath(new URL("./cs.mjs", import.meta.url)));
  return `node "${cli}" worktrees ${args}`.trim();
}

/** The key of one hand-out: four signs nobody misreads, drawn anew each time. */
const newKey = () => Array.from({ length: 4 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[randomInt(31)]).join("");
/** How a hand-out is named: `3-k3f9`, or `3` for a copy nobody holds. */
export const handOut = (n, entry) => (entry?.key ? `${n}-${entry.key}` : String(n));

// ── The register ────────────────────────────────────────────────────────────

/** `{ slots: { "<n>": entry }, freed: { "<n>": ISO date } }`. */
export function readRegister(main) {
  const file = registerFile(main);
  let register = readJson(file, null);
  // On Windows a file being replaced cannot be read for an instant: only one that stays unreadable is.
  for (let attempt = 0; register === null && existsSync(file) && attempt < 40; attempt++) { sleep(50); register = readJson(file, null); }
  // Unreadable is not empty: read as « nobody holds anything », it would hand out every held copy.
  if (register === null && existsSync(file)) {
    throw new PoolError(`${file} cannot be read: no copy is handed out. Delete it once no session works in the pool.`);
  }
  return { slots: register?.slots || {}, freed: register?.freed || {} };
}

/** False, and nothing written, once the lock is no longer ours: somebody else has read the register since. */
function writeRegister(main, register, lock) {
  const file = registerFile(main);
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, JSON.stringify(register, null, 2), "utf8");
  // On Windows a reader that has the file open refuses the rename for an instant.
  for (let attempt = 0; ; attempt++) {
    if (!lock.held()) { rmSync(draft, { force: true }); return false; }
    try { renameSync(draft, file); return true; }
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
        if (writeRegister(main, register, lock)) return answer;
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
export function callerOf({ env = process.env, sessions = [], pid = null, tty = !!process.stdin.isTTY, parent = process.ppid, platform = process.platform } = {}) {
  if (pid) return { pid };
  const session = env.CLAUDE_CODE_SESSION_ID || null;
  const own = Number(env.CLAUDE_PID) || null;
  const open = sessions.find((s) => s.pid === own) || (session && sessions.find((s) => s.sessionId === session)) || null;
  if (open) return { pid: open.pid, session: open.sessionId ?? session, procStart: open.procStart ?? null, name: open.name ?? null };
  if (own) return { pid: own, session };
  // Under Git Bash the parent of a Windows program is a relay that ends with the command, not the terminal.
  return tty && !(platform === "win32" && env.MSYSTEM) ? { pid: parent } : { pid: null, session };
}

/** The command at work on a copy right now, taking it or giving it back: its pid, or null. */
function busyWith(entry, alive, now) {
  const pid = entry?.returning ?? entry?.preparing;
  // A machine asleep for the night wakes with its command still at work: only a day says the pid was given to another.
  return pid && alive(pid) && now - (Date.parse(entry.busySince) || now) < 24 * HOUR ? pid : null;
}

/** Whether the process an entry names is still the one that took the copy. */
export function holderAlive(entry, sessions, alive) {
  if (!entry.pid) return true;   // nothing to watch: only `give-back`, or a day untouched, frees it
  if (!alive(entry.pid)) return false;
  // The same pid on another process, when Claude Code's own file for it says so. A file not seen proves
  // nothing (another configuration folder, a file being rewritten): the holder is alive.
  const open = sessions.find((s) => s.pid === entry.pid);
  return !(open?.procStart && entry.procStart && open.procStart !== entry.procStart);
}

// ── The state of one copy ───────────────────────────────────────────────────

/** What a copy holds that exists nowhere else, in words, or null. Unknown → held. */
export function unsavedWork(path, { defaultBranch, liveRefs }) {
  const gitDir = gitDirOf(path);
  if (!gitDir) return "git cannot read it";
  const operation = operationIn(gitDir);
  if (operation) return `an operation is in progress (${operation})`;
  if (existsSync(join(gitDir, "index.lock"))) return "git is at work in it, or was killed there (index.lock)";
  const status = git(path, ["status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"], 120_000);
  if (!status.ok) return "git cannot read it";
  if (status.out) return `${plural(status.out.split(/\r?\n/).length, "file")} not committed`;
  const hidden = hiddenEdit(path);
  if (hidden) return `a change hidden from git in ${shown(hidden)}`;
  if (!defaultBranch) {
    // No server to push to: a commit is safe once a branch holds it.
    const branches = git(path, ["for-each-ref", "--count=1", "--contains=HEAD", "refs/heads"]);
    return branches.ok && branches.out ? null : "commits on no branch";
  }
  if (containedIn(path, `refs/remotes/${defaultBranch}`)) return null;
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
  const onDisk = existsSync(path);
  const activity = onDisk ? gitActivity(path) : 0;
  const answer = (state, why, extra = {}) => ({ n, path, state, why, branch: known?.branch ? shown(known.branch) : null, onDisk, activity, ...extra });
  const entry = register.slots[n] || null;
  const busy = busyWith(entry, alive, now);
  // A `take` killed while it created the copy: nobody was handed it, whoever asked is still alive or not.
  const unfinished = !!entry?.creating && !busy;
  const holder = entry && !unfinished && holderAlive(entry, sessions, alive) ? entry : null;
  const label = entry?.for ? `« ${shown(entry.for)} »` : null;
  const who = entry && ([
    label,
    entry.name || entry.session ? `session ${shown(entry.name || entry.session)}` : null,
    entry.pid ? `PID ${entry.pid}` : null,
  ].filter(Boolean).join(", ") || "taken outside a session");

  const open = onDisk ? sessionOpenIn(path, sessions) : null;
  if (open && holder?.pid !== open.pid) {
    return answer("taken", `session ${shown(open.name || open.sessionId)} is open in it (PID ${open.pid})`, { pid: open.pid });
  }
  if (busy && busy !== process.pid) return answer("taken", `${who}, being handed over right now`, { pid: entry.pid });

  if (holder) {
    const since = Date.parse(holder.since) || now;
    if (!onDisk && !known && (now - since) / HOUR >= FORGOTTEN_HOURS) return answer("absent", "not created yet");
    const touched = onDisk ? Math.max(since, lastActivity(path)) : since;
    const forgotten = !open && (now - touched) / HOUR >= FORGOTTEN_HOURS && onDisk && known && !unsavedWork(path, context);
    const when = new Date(since).toISOString().slice(0, 16).replace("T", " ");
    return answer(forgotten ? "forgotten" : "taken", `${who}, since ${when} UTC`, { pid: holder.pid, number: handOut(n, holder) });
  }

  if (!known) {
    if (!onDisk) return answer("absent", "not created yet");
    let names = ["?"];
    try { names = readdirSync(path); } catch { /* not a readable folder */ }
    if (names.length && unfinished) return answer("blocked", "what is left of a creation that was interrupted: delete that folder");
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
  // Git's own lock, there for as long as it creates a copy. Any other is a person's, whatever the register says.
  if (unfinished && known.locked && known.lockReason === "initializing") {
    return now - (Date.parse(entry.since) || 0) < CREATION_MINUTES * 60_000
      ? answer("taken", `its creation was interrupted; it is made again ${CREATION_MINUTES} min after it began`)
      : answer("absent", "its creation was interrupted", { unfinished: true });
  }
  if (known.locked) {
    const pid = lockPid(known.lockReason);
    if (pid === null || alive(pid)) return answer("blocked", `locked${known.lockReason ? ` (${shown(known.lockReason)})` : " by hand"}`);
  }
  const work = unsavedWork(path, context);
  if (work) return answer("work", [work, label && `left by ${label}`].filter(Boolean).join(", "));
  // Taken through the pool by a session that ended, or given back since: free at once. Otherwise made or
  // moved by hand, and whoever did it may be about to write.
  const freed = Date.parse(register.freed[n]) || 0;
  if (!entry && activity > freed && (now - activity) / HOUR < RECENT_HOURS) {
    return answer("taken", `touched ${Math.max(1, Math.round((now - activity) / 60_000))} min ago, by nobody registered`);
  }
  return answer("free", "free");
}

/** Everything `inspect` reads, gathered once. `network` asks the server which commits its branches hold. */
function contextOf(main, pool, { alive = isAlive, now = Date.now(), configDirs = knownConfigDirs(), network = true, defaultBranch } = {}) {
  const list = git(main, ["worktree", "list", "--porcelain"]);
  if (!list.ok) throw new PoolError("git worktree list did not answer: no copy is handed out.");
  return {
    main, pool, alive, now, configDirs, defaultBranch, worktrees: parseWorktrees(list.out),
    liveRefs: network ? liveRemoteRefs(main, defaultBranch) : null, sessions: liveSessions(configDirs, alive),
  };
}

/** The main checkout and its pool, or the sentence that says why there is none. */
export function poolHere(dir, known) {
  const main = mainCheckoutOf(dir);
  if (!main) throw new PoolError(`${dir} is not in a git repository with a main checkout.`);
  const defaultBranch = known === undefined ? defaultRemoteBranch(main) : known;
  const pool = declaredPool(main, defaultBranch);
  if (pool?.invalid) throw new PoolError(`.castalie/worktrees.json cannot be read: ${pool.invalid}.`);
  if (pool?.off) throw new PoolError(`${basename(main)} declares "pool": false: its copies are handed out by a mechanism of its own.`);
  if (!pool) throw new PoolError(`${basename(main)} declares no pool. Commit { "pool": { "size": 8 } } in .castalie/worktrees.json on its default branch to fix how many copies it keeps.`);
  return { main, pool, defaultBranch };
}

// ── The table ───────────────────────────────────────────────────────────────

const WORDS = { free: "free", absent: "free", forgotten: "free", taken: "taken", work: "holds work", blocked: "blocked" };

/** One line per copy. The full numbers only where they are asked for: in `pool`, never in a list of other agents' copies. */
export function table(states, { numbers = false } = {}) {
  return states.map((s) => {
    const branch = s.branch ? ` · ${s.branch}` : "";
    const why = { free: "", forgotten: ` — untouched for a day, taken by ${s.why}` }[s.state] ?? ` — ${s.why}`;
    return `  ${(numbers && s.number ? s.number : String(s.n)).padEnd(numbers ? 7 : 2)}  ${WORDS[s.state].padEnd(10)}  ${shown(basename(s.path))}${branch}${why}`;
  }).join("\n");
}

// ── take ────────────────────────────────────────────────────────────────────

/**
 * The default branch, up to date when the server answers: `{ defaultBranch, online }`, `defaultBranch`
 * null in a repository without a remote. The server is asked its name each time: a clone made before it
 * changed, or that never learned it, would go on with another one's number and commit.
 */
function currentDefault(main) {
  const remotes = git(main, ["remote"], 30_000);
  if (!remotes.ok) throw new PoolError("git did not answer: no copy is handed out.");
  if (!remotes.out) return { defaultBranch: null, online: true };
  const names = remotes.out.split(/\r?\n/);
  const remote = names.includes("origin") ? "origin" : names[0];
  const head = remote.startsWith("-") ? null : /^ref: refs\/heads\/([^-\s]\S*)\tHEAD$/m.exec(git(main, ["ls-remote", "--symref", remote, "HEAD"], 60_000).out);
  const known = defaultRemoteBranch(main);
  const defaultBranch = head ? `${remote}/${head[1]}` : known;
  if (!defaultBranch) throw new PoolError("the default branch of the server is unknown here, and the server did not say: no copy is handed out.");
  const online = fetchDefault(main, defaultBranch);
  if (online && git(main, ["symbolic-ref", `refs/remotes/${remote}/HEAD`]).out !== `refs/remotes/${defaultBranch}`) {
    git(main, ["symbolic-ref", `refs/remotes/${remote}/HEAD`, `refs/remotes/${defaultBranch}`]);
  }
  return { defaultBranch, online };
}

/** Brings the default branch up to date; false when the server did not answer. */
function fetchDefault(main, defaultBranch) {
  const [remote, ...rest] = defaultBranch.split("/");
  const branch = rest.join("/");
  for (let attempt = 0; attempt < 4; attempt++) {
    if (git(main, ["fetch", "--quiet", remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`], 300_000).ok) return true;
    // Two takers fetching at once: one loses the ref's lock, and the ref is up to date all the same.
    const head = git(main, ["ls-remote", remote, `refs/heads/${branch}`], 60_000);
    if (!head.ok) return false;
    if (head.out.split("\t")[0] === git(main, ["rev-parse", `refs/remotes/${defaultBranch}`]).out) return true;
    sleep(300 * (attempt + 1));
  }
  return false;
}

/** Run in each submodule already initialised: the commit its copy records, and nothing ignored overwritten. */
const FOLLOW = 'git cat-file -e "$sha1^{commit}" 2>/dev/null || git fetch --quiet || true; '
  + 'git cat-file -e "$sha1^{commit}" 2>/dev/null || git fetch --quiet origin "$sha1"; '
  + 'git checkout --quiet --detach --no-overwrite-ignore "$sha1"';

/**
 * What keeps a copy from being on `commit` with nothing of its own in it, or null. Judged on the copy, not
 * on git's exit code: a `post-checkout` hook that fails gives its own.
 */
function notSettled(path, commit, said) {
  if (git(path, ["rev-parse", "HEAD"]).out !== commit) return lastLine(said);
  if (existsSync(join(path, ".gitmodules"))) {
    const followed = git(path, ["submodule", "foreach", "--quiet", "--recursive", FOLLOW], 1_800_000);
    if (!followed.ok) return lastLine(followed.err);
  }
  const status = git(path, ["status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"], 120_000);
  if (!status.ok) return "git cannot read it";
  const files = status.out.split(/\r?\n/).filter(Boolean);
  return files.length ? `once on the default branch it shows ${plural(files.length, "file")} of its own (${shown(files[0].replace(/^\S+\s+/, ""))})` : null;
}

/**
 * Moves a copy to `commit`, detached, or leaves it where it was and says why. An ignored file in the way
 * makes git refuse: by default it would overwrite it.
 */
function moveTo(path, commit) {
  const branch = git(path, ["symbolic-ref", "--quiet", "--short", "HEAD"]).out;
  const before = branch || git(path, ["rev-parse", "HEAD"]).out;
  const done = git(path, ["checkout", "--detach", "--no-overwrite-ignore", commit], 1_800_000);
  const problem = notSettled(path, commit, done.err);
  if (problem) {
    git(path, ["checkout", "--no-overwrite-ignore", ...(branch ? [] : ["--detach"]), before], 1_800_000);
    if (existsSync(join(path, ".gitmodules"))) git(path, ["submodule", "foreach", "--quiet", "--recursive", FOLLOW], 1_800_000);
  }
  return problem;
}

/** Puts a copy this process has just reserved on `commit`. Returns what stops it, or null. */
function prepare(main, slot, commit) {
  if (slot.state !== "absent") return moveTo(slot.path, commit);
  if (slot.registered || slot.unfinished) {
    // The one `--force` of this file: a creation cut short, still under git's own lock, handed to nobody.
    const still = parseWorktrees(git(main, ["worktree", "list", "--porcelain"]).out).find((w) => samePath(real(w.path), real(slot.path)));
    const force = slot.unfinished && still?.locked && still.lockReason === "initializing";
    // Twice forced is « locked too »: the lock stays until the end, so a removal killed half-way starts again.
    const dropped = git(main, ["worktree", "remove", ...(force ? ["--force", "--force"] : []), slot.path], 600_000);
    if (!dropped.ok) return lastLine(dropped.err);
  }
  const done = git(main, ["worktree", "add", "--detach", slot.path, commit], 1_800_000);
  // Just made, it can hold nobody's work: whatever git shows in it comes from the repository itself.
  return existsSync(slot.path) && git(slot.path, ["rev-parse", "HEAD"]).out === commit ? null : lastLine(done.err);
}

/** What the register says of copy `n`, to compare two readings of it. */
const entryOf = (register, n) => JSON.stringify([register.slots[n] ?? null, register.freed[n] ?? null]);

/**
 * Chooses a copy and reserves it. Git's scans run outside the lock; under it, only what can have changed
 * since is looked at again, and a copy that moved is scanned anew. `{ slot, before }`, `before` being the
 * live holder's entry a forgotten copy is taken from, or `{ states }`.
 */
function reserve(base, options, refused, entry) {
  const { main, pool } = base;
  // Each copy with what the register said of it WHEN it was judged: compared with a later reading, a copy
  // somebody took in between would still look free.
  const seen = new Map(), judged = new Map();
  for (;;) {
    const context = { ...contextOf(main, pool, { ...options, defaultBranch: base.defaultBranch, network: false }), liveRefs: base.liveRefs, register: readRegister(main) };
    const pick = (wanted) => [...seen.values()].find((s) => s.state === wanted && !refused.has(s.n));
    for (const [n, entry] of judged) if (entry !== entryOf(context.register, n)) { seen.delete(n); judged.delete(n); }
    for (let n = 1; n <= pool.size && !pick("free"); n++) {
      if (seen.has(n)) continue;
      seen.set(n, inspect(n, context));
      judged.set(n, entryOf(context.register, n));
    }
    // Creating one more on a full disk leaves nobody room to work.
    const disk = diskOf(dirname(main));
    const room = !disk || disk.free >= (options.minFreeBytes ?? MIN_FREE_BYTES);
    const slot = pick("free") ?? (room ? pick("absent") : null) ?? pick("forgotten");
    if (!slot) {
      const full = [...seen.values()].map((s) => {
        if (refused.has(s.n)) return { ...s, state: "blocked", why: refused.get(s.n) };
        return s.state === "absent" ? { ...s, state: "blocked", why: `not created: the disk has ${formatBytes(disk.free)} left` } : s;
      });
      return { states: full };
    }
    options.beforeReserving?.(slot);   // a test takes copies here, between the choice and the lock
    let before = null;
    const reserved = withRegister(main, (register) => {
      const moved = entryOf(register, slot.n) !== judged.get(slot.n)
        || existsSync(slot.path) !== slot.onDisk
        || (slot.onDisk && (gitActivity(slot.path) !== slot.activity || sessionOpenIn(slot.path, liveSessions(context.configDirs, context.alive))));
      if (moved) return false;
      before = slot.state === "forgotten" ? register.slots[slot.n] : null;
      register.slots[slot.n] = { ...entry, since: new Date().toISOString(), preparing: process.pid, busySince: new Date().toISOString(), ...(slot.state === "absent" ? { creating: true } : {}) };
      delete register.freed[slot.n];
      return true;
    });
    if (reserved) return { slot, before };
    seen.delete(slot.n);
  }
}

/** The main checkout, its pool as the server declares it now, and what judging its copies needs. */
function openPool(dir, options) {
  const main = mainCheckoutOf(dir);
  if (!main) throw new PoolError(`${dir} is not in a git repository with a main checkout.`);
  rememberConfigDir();   // so that a session of another configuration folder is seen by every taker
  const { defaultBranch, online } = currentDefault(main);
  const { pool } = poolHere(dir, defaultBranch);
  poolSeenAt(main, pool);
  return { ...contextOf(main, pool, { ...options, defaultBranch }), online };
}

/**
 * Takes a copy: `{ n, number, path, commit, size, online }`, or `{ full: true, states }` when none can be handed out.
 * `label` says what it is for, to whoever finds every copy taken; `wait` is in minutes.
 */
export function take(dir, { label = null, pid = null, wait = 0, env, tty, parent, onWait = () => {}, ...options } = {}) {
  const until = Date.now() + wait * 60_000;
  let base = openPool(dir, options);
  const entry = { ...callerOf({ env, pid, tty, parent, sessions: base.sessions }), for: label, key: newKey() };
  const refused = new Map();
  for (let told = false; ;) {
    const { main, pool, defaultBranch, online } = base;
    const head = git(main, ["rev-parse", "--verify", `${defaultBranch ? `refs/remotes/${defaultBranch}` : "HEAD"}^{commit}`]);
    if (!head.ok) throw new PoolError("the default branch names no commit here: nothing to put a copy on.");
    const { slot, before, states } = reserve(base, options, refused, entry);
    if (!slot) {
      const full = { full: true, main, pool, states };
      if (Date.now() >= until) return full;
      if (!told) onWait(full);
      told = true;
      sleep(Math.min(15_000, until - Date.now()));
      refused.clear();
      base = openPool(dir, options);   // the server has moved meanwhile: a branch merged there frees its copy
      continue;
    }
    const problem = prepare(main, slot, head.out);
    options.afterPreparing?.(slot);   // a test gives the copy to another here
    const ours = withRegister(main, (register) => {
      const held = register.slots[slot.n];
      // Given to another meanwhile: theirs, whatever was done here, and this taker chooses again.
      if (held?.key !== entry.key || held.preparing !== process.pid) return false;
      if (!problem) { for (const mark of ["preparing", "creating", "busySince"]) delete held[mark]; return true; }
      // A removal git could not finish: the entry goes on saying what that folder is.
      if (slot.unfinished) { delete held.preparing; return true; }
      // A holder who is still there keeps the copy nobody could take from them.
      if (before) { register.slots[slot.n] = before; return true; }
      delete register.slots[slot.n];
      // The attempt itself moved git's files in it: without this, it would read as somebody's hand.
      register.freed[slot.n] = new Date().toISOString();
      return true;
    });
    if (!ours) continue;
    if (!problem) {
      const never = slot.state === "absent" ? unsavedWork(slot.path, base) : null;
      return { n: slot.n, number: handOut(slot.n, entry), path: slot.path, size: pool.size, commit: head.out, branch: defaultBranch, online, ...(never ? { never } : {}) };
    }
    refused.set(slot.n, problem);
  }
}

/** Takes copy `target` as it was left, work included, for whoever finishes it. Resets nothing, draws a new key. */
export function resume(dir, target, { label = null, pid = null, env, tty, parent, ...options } = {}) {
  const base = openPool(dir, options);
  const { n, key } = slotNamed(base.main, base.pool, target, dir);
  const path = slotPath(base.main, base.pool, n);
  if (!base.worktrees.some((w) => samePath(real(w.path), real(path)))) throw new PoolError(`copy ${n} was never created: there is nothing to resume.`);
  const caller = callerOf({ env, pid, tty, parent, sessions: base.sessions });
  const entry = { ...caller, for: label, key: newKey(), since: new Date().toISOString() };
  withRegister(base.main, (register) => {
    refuseIfHeld(n, key, path, register, caller, base);
    register.slots[n] = entry;
    delete register.freed[n];
  });
  return { n, number: handOut(n, entry), path, size: base.pool.size, branch: base.worktrees.find((w) => samePath(real(w.path), real(path))).branch, holds: unsavedWork(path, base) };
}

/**
 * Throws when copy `n` is somebody else's: a live holder in the register, a session open in it, or
 * another hand-out than the one `key` names, taken by the same session for another of its agents.
 */
function refuseIfHeld(n, key, path, register, caller, { configDirs, alive }) {
  const sessions = liveSessions(configDirs, alive);
  const entry = register.slots[n];
  const other = entry?.pid && entry.pid !== caller.pid && holderAlive(entry, sessions, alive) ? entry : null;
  const open = sessionOpenIn(path, sessions);
  const who = other || (open && open.pid !== caller.pid ? { name: open.name, session: open.sessionId, pid: open.pid } : null);
  if (who) throw new PoolError(`copy ${n} is held by ${shown(who.name || who.session || "another session")} (PID ${who.pid}): that session gives it back, or frees it when it ends.`);
  // A creation cut short was handed to nobody: its key was never printed, and is not asked.
  const printed = entry && !(entry.creating && !busyWith(entry, alive, Date.now()));
  if (printed && (entry.key ?? null) !== key && holderAlive(entry, sessions, alive)) {
    const whose = `held${entry.for ? ` for « ${shown(entry.for)} »` : ""}`;
    throw new PoolError(key
      ? `${n}-${key} is not what copy ${n} is held under now: it is ${whose}. Given back or resumed since, or mistyped: check the number your own \`take\` printed. If you already gave it back, leave the copy alone.`
      : `copy ${n} is ${whose}. If that is your work, name it by the full number \`take\` printed for it (\`cs worktrees pool\` shows it again); otherwise leave it alone.`);
  }
  if (key && !entry) throw new PoolError(`nobody holds copy ${n} any more: ${n}-${key} is over. If its work is yours and still there, \`give-back ${n}\` puts the copy back.`);
  const busy = busyWith(entry, alive, Date.now());
  if (busy && busy !== process.pid) throw new PoolError(`copy ${n} is being handed over by another command (PID ${busy}): try again.`);
}

// ── give-back ───────────────────────────────────────────────────────────────

/** The copy a number (`3`, or `3-k3f9` for one hand-out) or a path names, `{ n, key }`; without either, the one `dir` stands in. */
function slotNamed(main, pool, target, dir) {
  const numbered = /^(\d+)(?:-(.*))?$/.exec((target || "").toLowerCase());
  if (numbered) {
    if (numbered[2] !== undefined && !/^[a-z0-9]{4}$/.test(numbered[2])) throw new PoolError(`${shown(target)} is not a number \`take\` prints, such as 3-k3f9.`);
    const n = Number(numbered[1]);
    if (n >= 1 && n <= pool.size) return { n, key: numbered[2] ?? null };
    throw new PoolError(`the pool has ${plural(pool.size, "copy", "copies")}, numbered from 1: there is no ${numbered[1]}.`);
  }
  const path = real(resolve(dir, target || "."));
  for (let n = 1; n <= pool.size; n++) {
    const slot = real(slotPath(main, pool, n));
    if (samePath(slot, path) || inside(path, slot)) return { n, key: null };
  }
  throw new PoolError(`${shown(path, 300)} is not a copy of the pool. Name one by its number.`);
}

/**
 * Gives a copy back: on the default branch, free for the next. Refused while it holds work of its own.
 * The copy stays held while git scans and moves it, outside the lock: the others go on taking theirs.
 */
export function giveBack(dir, target, { pid = null, env, tty, parent, ...options } = {}) {
  // Up to date first: a branch merged and deleted on the server is work that is safe.
  const base = openPool(dir, options);
  const { main, pool, defaultBranch } = base;
  const { n, key } = slotNamed(main, pool, target, dir);
  const path = slotPath(main, pool, n);
  const caller = callerOf({ env, pid, tty, parent, sessions: base.sessions });
  let before;
  withRegister(main, (register) => {
    refuseIfHeld(n, key, path, register, caller, base);
    before = register.slots[n];
    register.slots[n] = { ...(before ?? { ...caller, since: new Date().toISOString() }), returning: process.pid, busySince: new Date().toISOString() };
  });
  let problem = null;
  try {
    if (existsSync(path)) {
      if (!base.worktrees.some((w) => samePath(real(w.path), real(path)))) problem = "its folder is not a copy of this repository";
      else {
        const work = unsavedWork(path, base);
        problem = work ? `${work}. Commit and push it, or drop it, then give the copy back`
          : moveTo(path, git(main, ["rev-parse", defaultBranch ? `refs/remotes/${defaultBranch}` : "HEAD"]).out);
      }
    }
  } finally {
    withRegister(main, (register) => {
      if (register.slots[n]?.returning !== process.pid) return;
      if (problem === null) { delete register.slots[n]; register.freed[n] = new Date().toISOString(); }
      else if (before) register.slots[n] = before;
      else delete register.slots[n];
    });
  }
  if (problem) throw new PoolError(`copy ${n} stays as it is: ${problem}.`);
  return { n, path, size: pool.size };
}

// ── pool ────────────────────────────────────────────────────────────────────

/** Every copy of the pool and the ones outside it, judged on the server as it is now. Moves nothing. */
export function poolState(dir, options = {}) {
  const base = openPool(dir, options);
  const { main, pool } = base;
  const context = { ...base, register: readRegister(main) };
  const states = [];
  for (let n = 1; n <= pool.size; n++) states.push(inspect(n, context));
  const [, ...linked] = context.worktrees;
  const outside = linked.filter((w) => !w.bare && !slotNumber(main, pool, w.path)).map((w) => shown(w.path, 300));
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
    else if (a === "--resume") args.resume = value();
    else if (a === "--pid" || a === "--wait") {
      const number = Number(value());
      if (!Number.isInteger(number) || number <= 0) throw new PoolError(a === "--pid" ? "--pid takes a process number." : "--wait takes a number of minutes.");
      args[a.slice(2)] = number;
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
      const caller = { label: args.label, pid: args.pid, ...options };
      if (args.resume !== undefined) {
        const back = resume(dir, args.resume, caller);
        log(args.json ? JSON.stringify(back, null, 2) : back.path);
        warn(`cs worktrees · copy ${back.n} of ${back.size}, as it was left${back.branch ? ` on ${shown(back.branch)}` : ""}${back.holds ? `: ${back.holds}` : ""}. Once the work is pushed: ${command(`give-back ${back.number}`)}`);
        return 0;
      }
      const full = (got) => `cs worktrees · ${basename(got.main)}: none of its ${plural(got.pool.size, "copy", "copies")} is free, and no other is created.\n${table(got.states)}`;
      const got = take(dir, { ...caller, wait: args.wait, onWait: (f) => warn(`${full(f)}\nWaiting up to ${args.wait} min for one.`) });
      if (got.full) {
        if (args.json) log(JSON.stringify({ full: true, size: got.pool.size, copies: got.states.map(({ number, ...s }) => s) }, null, 2));
        warn(`${full(got)}\nA copy marked taken is somebody's: leave it alone. Give back one of your own whose work is pushed, by the number \`take\` printed for it.\n`
          + `Finish the work left in one that holds some: ${command("take --resume <number>")}. Or wait for one: --wait <minutes>.`);
        return 3;
      }
      log(args.json ? JSON.stringify(got, null, 2) : got.path);
      warn(`cs worktrees · copy ${got.n} of ${got.size}, on ${shown(got.branch || "HEAD")} ${got.commit.slice(0, 9)}${got.online ? "" : " (the server did not answer: the last state known here)"}. `
        + `Create your branch in it. Once the work is pushed: ${command(`give-back ${got.number}`)}`);
      if (got.never) warn(`cs worktrees · a checkout nobody touched already shows ${got.never} (\`git status\` there): as long as the default branch does that, its copies cannot come back.`);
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
    log(`cs worktrees · ${basename(state.main)}: ${free} of ${plural(state.pool.size, "copy", "copies")} free.\n${table(state.states, { numbers: true })}`);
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
