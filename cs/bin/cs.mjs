#!/usr/bin/env node
// cs — cross-platform CLI for the Castalie project-management API.
//
// Talks REST to /api/pm/* on your Castalie endpoint. Mirrors the read side of the MCP
// verbs your agent uses, but is shell-friendly: search work items, read
// compact JSON cards, and pull/push the large markdown body of a brief or spec as
// a local file so you never shove a whole body through a tool argument.
//
// Strictly outward: this CLI reads strategy/briefs/specs and writes back their
// text (bodies). It never sends your source code — the one command that reads a
// folders, `artifact publish` and `site publish`, send the pages the person named.
//
// Config resolution (first hit wins per field):
//   env CASTALIE_ENDPOINT / CASTALIE_TOKEN (then the same two under the kit's first name)
//   .cs/config.json    ({ "endpoint": "...", "token": "..." }) searched upward from cwd;
//   .bg/config.json    then the first name's folder — the folder's two former names, still read
//                      after it so a token written before either rename keeps working
//
// Content buffer: .tmp/castalie-content/<type>/<id>.md — raw markdown whose sections are
//   delimited by <!-- @field <name> -->. The server composes/parses it; the CLI
//   round-trips the document verbatim.
//
// Routes (Castalie's PmContentController):
//   GET  /api/pm/search?q=<q>              -> { briefs, specs }
//   GET  /api/pm/brief/<id>                -> { brief, user_stories }
//   GET  /api/pm/spec/<id>                 -> { spec, phases, risks, acceptance_tests }
//   GET  /api/pm/content/<type>/<id>/body  -> text/markdown
//   PUT  /api/pm/content/<type>/<id>/body  <- { "Body": "<markdown>" }
//   POST /api/pm/proof-packs/<kind>/<id>   <- { "pack": {…}, "pr_url": "…" }  (kind = bug | spec | brief)
//   POST /api/pm/artifacts                 <- { title, description, artifact_id, base_revision, files: [{ path, content_base64 }] }
//   GET  /api/pm/artifacts                 -> { success, artifacts }
//   POST /api/pm/site                      <- multipart/form-data: paths (JSON array), files (one part each)
//   GET  /api/pm/site                      -> site_get's answer
//   GET  /api/pm/company-registry/<siren>/documents/<id>[?kind=acte|bilan] -> application/pdf
//
// Commands:
//   cs search <query>
//   cs brief <id>
//   cs spec <id>
//   cs content pull <type> <id>        # type = feature-brief | feature-spec | bug
//   cs content push <type> <id>
//   cs on-behalf                       # attended or not, and the workspace's robot account
//   cs agent-tasks report|install      # declare this workstation's agent tasks (agent-tasks.mjs)
//   cs worktrees take|give-back|pool   # a project's fixed number of working copies (worktree-pool.mjs)
//   cs worktrees sweep|status|install|uninstall  # give back the copies agents leave behind (worktree-sweep.mjs)
//   cs prompt screen --kind <k> ...    # screen a text written elsewhere with Jev (prompt-screen.mjs)
//   cs prompt gate <target> <id>       # clear a stored resume prompt before it is played; a scheduled run goes through (prompt-gate.mjs)
//   cs version                         # the running kit version
//   cs codex                           # project this kit into the layouts Codex reads
//   cs review-catalog [--markdown]     # the host's rules with the ids review findings cite (review-catalog.mjs)
//   cs review-bench check|monthly|seed # the review lenses scored on the team's regressions (review-bench.mjs)
//   cs instruction-bench run|status   # each section of the instruction file measured on real situations (instruction-bench.mjs)
//   cs attach <brief|spec|bug> <id> <file...>   # join local files to a thread (attach.mjs)
//   cs login [<workspace url>]         # sign this machine in when it has no token (auth.mjs)
//   cs proof-pack <command>            # compute a delivery's proof from the tools' files (proof-pack.mjs)
//   cs proof-pack push (--bug|--spec|--brief) <id>   # store the computed pack on that work item
//   cs artifact publish <folder> [--title <t>] [--description <d>] [--id <artifact_id> [--base-revision <n>]]   # a page or deck for the team (artifact.mjs)
//   cs artifact list                   # the workspace's artifacts
//   cs git-credential install [<url>]  # git asks the kit for a workspace's repositories; no password (git-credential.mjs)
//   cs git-credential get|store|erase  # git's credential protocol, called by git itself
//   cs site publish <folder> [--exclude <a,b>]   # the workspace's static site, uploaded as bytes (site.mjs)
//   cs site get                        # the site's address, live version and files
//   cs registry download <siren> <document_id> <file> [--kind acte|bilan]   # a filed PDF, straight to a file (registry.mjs)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findConfig } from "./config.mjs";
import { defaultEndpoint, loginCommand, NO_ENDPOINT_HELP, openBrowser, renew, resolveConnection, startLogin } from "./auth.mjs";
import { attachFiles } from "./attach.mjs";
import { ArtifactError, prepareArtifact } from "./artifact.mjs";
import { prepareSite, SiteError } from "./site.mjs";
import { downloadDocument, parseDownload, RegistryError } from "./registry.mjs";

const TYPES = new Set(["feature-brief", "feature-spec", "bug"]);

// ── Config ────────────────────────────────────────────────────────────────
// The resolution lives in config.mjs, shared with the plugin's local `castalie-files` MCP server, and
// the sign-in in auth.mjs: a token written by hand (environment, .cs/config.json) first, else the one
// `cs login` stored and renews by itself.
async function connection() {
  try {
    return await resolveConnection();
  } catch (e) {
    die(e.message);
  }
}

// ── HTTP ──────────────────────────────────────────────────────────────────
async function request(method, path, { json, raw, form } = {}) {
  let conn = await connection();
  const send = (token) => fetch(`${conn.endpoint}${path}`, {
    method,
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": raw ? "text/markdown, text/plain, */*" : "application/json",
      ...(json ? { "Content-Type": "application/json" } : {}),
    },
    // A FormData body sets its own multipart Content-Type, boundary included.
    body: json ? JSON.stringify(json) : form,
  });
  let res = await send(conn.token);
  if (res.status === 401 && conn.oauth) {
    try { conn = await renew(conn.endpoint, { path: conn.source, spent: conn.token }); } catch (e) { die(e.message); }
    res = await send(conn.token);
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      const answer = JSON.parse(text);
      msg = [answer.error, answer.path, answer.message].filter(Boolean).join(" — ") || msg;
    } catch { /* keep raw */ }
    if (res.status === 401) msg = `unauthorized — sign in again with '${loginCommand(conn.endpoint)}', or replace CASTALIE_TOKEN`;
    die(`${method} ${path} → HTTP ${res.status}: ${msg}`);
  }
  return raw ? text : (text ? JSON.parse(text) : {});
}

// ── Content buffer ──────────────────────────────────────────────────────────
function bufferPath(type, id) {
  return join(process.cwd(), ".tmp", "castalie-content", type, `${id}.md`);
}

// ── Commands ──────────────────────────────────────────────────────────────
async function cmdSearch(args) {
  const q = args._[0];
  if (!q) die("Usage: cs search <query>");
  print(await request("GET", `/api/pm/search?q=${encodeURIComponent(q)}`));
}

async function cmdBrief(args) {
  const id = args._[0];
  if (!id) die("Usage: cs brief <id>");
  print(await request("GET", `/api/pm/brief/${encodeURIComponent(id)}`));
}

async function cmdSpec(args) {
  const id = args._[0];
  if (!id) die("Usage: cs spec <id>");
  print(await request("GET", `/api/pm/spec/${encodeURIComponent(id)}`));
}

async function cmdContent(args) {
  const [action, type, id] = args._;
  if (!["pull", "push"].includes(action) || !TYPES.has(type) || !id) {
    die("Usage: cs content pull|push <type> <id>   (type = feature-brief | feature-spec | bug)");
  }
  const path = bufferPath(type, id);
  const route = `/api/pm/content/${type}/${encodeURIComponent(id)}/body`;

  if (action === "pull") {
    const body = await request("GET", route, { raw: true });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body, "utf8");
    console.log(`Pulled ${type} ${id} → ${path}`);
    return;
  }

  // push — send the buffer verbatim; the server parses the <!-- @field --> sections.
  if (!existsSync(path)) die(`No buffer at ${path}. Run 'cs content pull ${type} ${id}' first.`);
  const body = readFileSync(path, "utf8");
  await request("PUT", route, { json: { Body: body }, raw: true });
  console.log(`Pushed ${type} ${id}`);
}

// ── On whose behalf ─────────────────────────────────────────────────────────
// Whether this session runs unattended, and which account is the workspace's robot — the two
// facts a skill needs to decide whose name a spec or a brief carries (instructions/on-whose-behalf.md).
// Printed as ONE answer so a skill never parses a shell's environment itself: the syntax differs
// between shells, and a skill that reads `$CS_UNATTENDED` in PowerShell reads nothing, silently.
// No network: this says what the session was TOLD, and Castalie is what checks the account.
function truthy(value) {
  return typeof value === "string" && ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function cmdOnBehalf() {
  let fromFile = {};
  const path = findConfig(process.cwd());
  if (path) {
    try { fromFile = JSON.parse(readFileSync(path, "utf8")); }
    catch (e) { die(`Cannot parse ${path}: ${e.message}`); }
  }
  const envId = process.env.CS_ROBOT_USER_ID?.trim();
  const envEmail = process.env.CS_ROBOT_EMAIL?.trim();
  const rawId = envId || fromFile.robot_user_id;
  const robotUserId = rawId === undefined || rawId === null || rawId === "" ? null : Number(rawId);
  if (robotUserId !== null && !(Number.isInteger(robotUserId) && robotUserId > 0)) {
    die(`The robot account id must be a positive integer, got '${rawId}' (${envId ? "CS_ROBOT_USER_ID" : path}).`);
  }
  const robotEmail = envEmail || fromFile.robot_email || null;
  print({
    unattended: truthy(process.env.CS_UNATTENDED),
    robot_user_id: robotUserId,
    robot_email: robotEmail,
    source: envId || envEmail ? "environment" : (fromFile.robot_user_id || fromFile.robot_email ? path : null),
  });
}

// Joins files from this machine to a brief, spec or bug thread. The same module as the plugin's
// `castalie-files` MCP server: the bytes are read here, images made lighter first unless told not to.
async function cmdAttach(args) {
  const [entityType, entityId, ...files] = args._;
  if (!["brief", "spec", "bug"].includes(entityType) || !entityId || files.length === 0) {
    die("Usage: cs attach <brief|spec|bug> <id> <file...> [--name <shown name>] [--message <id>] [--no-compress] [--max-width <px>] [--quality <1-100>]");
  }
  try {
    print(await attachFiles({
      entityType,
      entityId: Number(entityId),
      filePaths: files,
      fileName: typeof args.name === "string" ? args.name : undefined,
      messageId: args.message ? Number(args.message) : undefined,
      compress: args["no-compress"] ? false : undefined,
      maxWidth: args["max-width"],
      quality: args.quality,
    }));
  } catch (e) {
    die(e.code === "login_required" ? `${e.message} Run '${loginCommand(e.endpoint)}' first.` : e.message);
  }
}

// Signs this machine in to the workspace when it has no token: opens the browser on the workspace's
// own sign-in, waits for the approval on a loopback address, and stores the sign-in for the kit to renew.
async function cmdLogin(args) {
  const endpoint = args._[0] || defaultEndpoint();
  if (!endpoint) die(NO_ENDPOINT_HELP);
  let login;
  try { login = await startLogin(endpoint); } catch (e) { die(`The sign-in could not start: ${e.message}`); }
  console.log(`Opening the browser to sign in to ${endpoint}. If it does not open, visit:\n${login.url}`);
  openBrowser(login.url);
  // The loopback listener is unref'd so it never holds the MCP server open; here the CLI has nothing
  // else to wait on, so this keeps the process alive until the browser comes back.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await login.done;
    console.log(`Signed in to ${endpoint}. 'cs attach' and the castalie-files tools can reach it now.`);
  } catch (e) {
    die(`The sign-in did not complete: ${e.message}`);
  } finally {
    clearInterval(keepAlive);
  }
}

// Stores the pack `proof-pack compute` wrote on the bug, spec or brief it proves. The pack is checked
// here first by the same rules Castalie applies — schema, and a verdict that follows from its checks —
// so a refusal is read before a round trip. It carries paths, counts and hashes, never a file's content.
async function cmdProofPackPush(args) {
  const kinds = ["bug", "spec", "brief"].filter((k) => args[k] !== undefined);
  const kind = kinds[0];
  const id = kind ? args[kind] : undefined;
  if (kinds.length !== 1 || typeof id !== "string" || !/^\d+$/.test(id)) {
    die("Usage: cs proof-pack push (--bug|--spec|--brief) <id> [--pack <file>] [--pr <url>]");
  }
  const proof = await import("./proof-pack.mjs");
  const packPath = typeof args.pack === "string" ? args.pack : join(".tmp", "proof", "proof-pack.json");
  let pack;
  try { pack = JSON.parse(readFileSync(packPath, "utf8")); }
  catch (e) { die(`No readable pack at ${packPath} (${e.message}). Run 'cs proof-pack compute' first.`); }
  const problems = proof.validatePack(pack);
  if (problems.length) die(`The pack at ${packPath} is refused before it is sent:\n${problems.join("\n")}`);
  const prUrl = typeof args.pr === "string" ? args.pr : null;
  const stored = await request("POST", `/api/pm/proof-packs/${kind}/${id}`, { json: { pack, pr_url: prUrl } });
  console.log(`Stored the pack on ${kind} ${id}: ${stored.verdict ?? pack.verdict}, commit ${String(pack.commit ?? "").slice(0, 7)}${stored.proof_pack_id ? ` (pack ${stored.proof_pack_id})` : ""}`);
}

// Publishes a folder as an artifact for the workspace's members (artifact.mjs), or lists them. The
// limits are checked before anything is sent; the server's answer is printed as it comes.
async function cmdArtifact(args) {
  const [action, folder] = args._;
  if (action === "list") return print(await request("GET", "/api/pm/artifacts"));
  if (action !== "publish" || !folder || [args.title, args.description, args.id, args["base-revision"]].includes(true)) {
    die("Usage: cs artifact publish <folder> [--title <t>] [--description <d>] [--id <artifact_id> [--base-revision <n>]]   |   cs artifact list");
  }
  let body;
  try {
    body = prepareArtifact(folder, { title: args.title, description: args.description, artifactId: args.id, baseRevision: args["base-revision"] });
  } catch (e) {
    if (e instanceof ArtifactError) die(`${e.error}${e.path ? ` (${e.path})` : ""}: ${e.message}`);
    throw e;
  }
  const answer = await request("POST", "/api/pm/artifacts", { json: body });
  print(answer);
  if (answer.success === false) process.exitCode = 1;
}

// Publishes a folder as the workspace's static site (site.mjs), or reads it. The folder's bytes are
// uploaded by this process: none of them passes through the agent's tool calls (ticket 367).
async function cmdSite(args) {
  const [action, folder] = args._;
  if (action === "get") return print(await request("GET", "/api/pm/site"));
  if (action !== "publish" || !folder || args.exclude === true) {
    die("Usage: cs site publish <folder> [--exclude <folder,folder>]   |   cs site get");
  }
  let prepared;
  try {
    prepared = prepareSite(folder, { exclude: args.exclude });
  } catch (e) {
    if (e instanceof SiteError) die(`${e.error}${e.path ? ` (${e.path})` : ""}: ${e.message}`);
    throw e;
  }
  const started = Date.now();
  const answer = await request("POST", "/api/pm/site", { form: prepared.form });
  print({
    ...answer,
    ...(prepared.skipped.length ? { skipped_files: prepared.skipped } : {}),
    upload_seconds: Math.round((Date.now() - started) / 100) / 10,
  });
  if (answer.success === false) process.exitCode = 1;
}

// Writes a PDF filed with the company register to a file (registry.mjs): the bytes never pass through
// the conversation, which the MCP verb's base64 did. Only the file, its size and its SHA-256 are printed.
async function cmdRegistry(args) {
  const [action, ...rest] = args._;
  if (action !== "download") die("Usage: cs registry download <siren> <document_id> <file> [--kind acte|bilan]");
  try {
    print(await downloadDocument(parseDownload({ ...args, _: rest })));
  } catch (e) {
    if (e instanceof RegistryError) die(`${e.error}: ${e.message}`);
    die(e.code === "login_required" ? `${e.message} Run '${loginCommand(e.endpoint)}' first.` : e.message);
  }
}

// ── arg parsing / output ────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

function print(obj) { console.log(JSON.stringify(obj, null, 2)); }
function die(msg) { console.error(`cs: ${msg}`); process.exit(1); }

const HELP = `cs — Castalie project-management CLI

  cs search <query>                 # briefs + specs matching the query
  cs brief <id>                     # a brief with its user stories
  cs spec <id>                      # a spec with its phases, risks, acceptance tests
  cs content pull <type> <id>       # type = feature-brief | feature-spec | bug
  cs content push <type> <id>
  cs on-behalf                      # unattended or not, and the workspace's robot account
  cs attach <brief|spec|bug> <id> <file...>
                                    # join local files to a thread; images made lighter first
                                    #   (--no-compress, --max-width <px>, --quality <1-100>,
                                    #    --name <shown name>, --message <id>)
  cs login [<workspace url>]        # sign this machine in when it has no token
  cs proof-pack help                # the proof of a delivery, computed from the tools' files:
                                    #   canary, compute, render, gate (instructions/proof-pack.md)
  cs proof-pack push (--bug|--spec|--brief) <id> [--pack <file>] [--pr <url>]
                                    # store the computed pack on that work item in Castalie
  cs artifact publish <folder> [--title <t>] [--description <d>] [--id <artifact_id> [--base-revision <n>]]
                                    # publish a page or a deck (index.html at the folder's root) for
                                    #   the workspace's members; --id replaces that artifact in place;
                                    #   --base-revision is the one read with artifact_read, and the
                                    #   publication is refused once another is served
  cs artifact list                  # the workspace's artifacts, with their addresses
  cs git-credential install [<workspace or clone url>]
                                    # git asks the kit for that workspace's repositories (clone,
                                    #   pull, push): no password issued, none printed, none typed
  cs site publish <folder> [--exclude <folder,folder>]
                                    # publish the folder as the workspace's static site (the WHOLE
                                    #   site: a file left out is gone); its bytes are uploaded here,
                                    #   never through a tool call. Dotfiles, README/CLAUDE/AGENTS.md,
                                    #   node_modules and unserved types (.less) stay, and are listed
  cs site get                       # the site's address, live version and files
  cs registry download <siren> <document_id> <file> [--kind acte|bilan]
                                    # a PDF filed with the French company register (from
                                    #   company_registry_documents), written straight to <file>
  cs agent-tasks help               # declare this workstation's agent tasks to Castalie
  cs worktrees take|give-back|pool  # take a free working copy of the project, return it, see who
                                    #   holds which
  cs worktrees help                 # give back the agent copies and build outputs nobody uses
  cs prompt screen --kind <kind> (--file <path> | --stdin) [--sender <label>] [--subject <s>] [--json]
                                    # screen a text written elsewhere with Jev before an unattended
                                    #   agent reads it; exit 0 = pass, 2 = refuse (fails closed)
  cs prompt gate scheduled-run|decision-resume <id> [-- <command> <args...>]
                                    # read a stored prompt from Castalie; a resume is screened by
                                    #   Jev and closed on a refusal, a scheduled run goes through;
                                    #   launch <command> on a pass only
  cs version                        # the version of the kit that is running
  cs codex [--verify|--check]       # project this kit's skills, instructions and agents into
                                    #   .agents/ and .codex/ here, for a Codex session
  cs review-catalog [--root <dir>] [--markdown]
                                    # the host's instruction files, one rule per heading, with the
                                    #   rule_id a review finding cites
  cs review-bench check|monthly|seed|lenses
                                    # the review lenses scored on the team's own regressions: only
                                    #   the modified lens in a pull request, every lens once a month
  cs instruction-bench run|seed|sections|status
                                    # each section of the instruction file replayed with and without
                                    #   it on situations from real sessions, under a monthly ceiling
  cs bug-evaluation help              # local isolated bug-evaluation runner

Config: env CASTALIE_ENDPOINT / CASTALIE_TOKEN, or .cs/config.json { "endpoint", "token" }.
On whose behalf: env CS_UNATTENDED, CS_ROBOT_USER_ID / CS_ROBOT_EMAIL, or .cs/config.json
  { "robot_user_id", "robot_email" }.
Castalie never sees your code — this CLI only carries work items, their text, and the pages you publish for the team.`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "bug-evaluation") {
    const runner = await import("./bug-evaluation-runner.mjs");
    return runner.runCli(rest);
  }
  // `codex` parses its own flags — two of them are directories resolved against the caller's
  // working directory — so the raw tail goes through untouched, as `bug-evaluation`'s does. Its
  // defaults need no argument: the plugin root is this file's own folder one level up, and the
  // repository to write into is where the user is standing.
  // `agent-tasks` repeats `--match`, which the shared parser would collapse to its last value.
  if (cmd === "agent-tasks") {
    const agentTasks = await import("./agent-tasks.mjs");
    return agentTasks.runCli(rest);
  }
  // `worktrees` repeats `--protect`, which the shared parser would collapse to its last value.
  if (cmd === "worktrees") {
    const sweep = await import("./worktree-sweep.mjs");
    return sweep.runCli(rest);
  }
  // `prompt` answers with an exit code (0 = pass, 2 = refuse) that a caller's script branches on.
  if (cmd === "prompt" && rest[0] === "gate") {
    const gate = await import("./prompt-gate.mjs");
    process.exitCode = await gate.runCli(rest.slice(1));
    return;
  }
  if (cmd === "prompt") {
    const screen = await import("./prompt-screen.mjs");
    process.exitCode = await screen.runCli(rest);
    return;
  }
  // `proof-pack` answers with its verdict as an exit code, and repeats `--results`, which the shared
  // parser would collapse. Only `push` talks to Castalie, so only `push` stays here.
  if (cmd === "proof-pack" && rest[0] === "push") return cmdProofPackPush(parseArgs(rest.slice(1)));
  if (cmd === "proof-pack") {
    const proof = await import("./proof-pack.mjs");
    process.exitCode = proof.runCli(rest);
    return;
  }
  // `git-credential` speaks git's protocol on stdin/stdout: the shared parser and print() stay out of it.
  if (cmd === "git-credential") {
    const helper = await import("./git-credential.mjs");
    process.exitCode = await helper.runCli(rest);
    return;
  }
  if (cmd === "codex") {
    const projection = await import("./build-codex.mjs");
    return projection.runCli(rest);
  }
  // `review-bench` answers with an exit code a pull request's check branches on (1 = a lens is blocked).
  if (cmd === "review-bench") {
    const bench = await import("./review-bench.mjs");
    return bench.runCli(rest);
  }
  if (cmd === "instruction-bench") {
    const bench = await import("./instruction-bench.mjs");
    return bench.runCli(rest);
  }
  if (cmd === "review-catalog") {
    const catalog = await import("./review-catalog.mjs");
    process.exitCode = catalog.runCli(rest);
    return;
  }
  const args = parseArgs(rest);
  switch (cmd) {
    case "search": return cmdSearch(args);
    case "brief": return cmdBrief(args);
    case "spec": return cmdSpec(args);
    case "content": return cmdContent(args);
    case "on-behalf": return cmdOnBehalf();
    case "attach": return cmdAttach(args);
    case "artifact": return cmdArtifact(args);
    case "site": return cmdSite(args);
    case "registry": return cmdRegistry(args);
    case "login": return cmdLogin(args);
    // What `kit_feedback_send` reports as `kit_version`: read from the manifest beside this file,
    // so a Claude and a Codex session name the same number without knowing where the plugin sits.
    case "version": return console.log(installedVersion());
    case undefined:
    case "-h":
    case "--help":
    case "help": return console.log(HELP);
    default: die(`Unknown command '${cmd}' in cs ${installedVersion()}. Run 'cs help' for what this version knows — and if you expected '${cmd}', the kit answering here is older than the one that has it.`);
  }
}

/// The version of the kit this file belongs to, read from the manifest beside it rather than
/// hardcoded. It exists for one sentence, in one place: the refusal above.
///
/// A host discovered why on 21 September 2026, the day `codex` shipped. Their repository pinned
/// the plugin at 1.5.3 while their user scope had 1.5.9, so `cs codex` resolved to the old kit and
/// answered `Unknown command 'codex'` — true, useless, and indistinguishable from a typo. They
/// worked around it by testing for `bin/build-codex.mjs` on disk instead of trusting the pin,
/// which is a fine remedy for them and one nobody else should have to invent. A subcommand added
/// after a pin will keep happening; naming the version turns the next occurrence into one line.
///
/// And it answered `an unknown version` from the day it shipped: `fileURLToPath` was never
/// imported, so the first line threw a `ReferenceError` that the `catch` below swallowed whole.
/// The sentence was written, reviewed and merged, and the only thing missing was the import —
/// which nothing could say, because a fallback is indistinguishable from a manifest that genuinely
/// cannot be read. A `catch` that returns a plausible value is how a defect gets to look like a
/// feature.
function installedVersion() {
  try {
    const manifest = join(dirname(fileURLToPath(import.meta.url)), "..", ".claude-plugin", "plugin.json");
    return JSON.parse(readFileSync(manifest, "utf8")).version ?? "an unknown version";
  } catch {
    return "an unknown version";
  }
}

main().catch((e) => die(e.message));
