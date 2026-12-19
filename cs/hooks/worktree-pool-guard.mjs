#!/usr/bin/env node
// cs — PreToolUse hook: in a repository that fixes how many working copies it keeps, no other is created.
//
// WHY A HOOK. « Reuse a copy » was written down, and on 19 December 2026 one repository held 420 of
// them: an agent that needs a folder types `git worktree add` with a name of its own, and nothing
// stood in the way. The refusal comes at that gesture, with the command that gives a copy.
//
// WHAT IT REFUSES, only where `.castalie/worktrees.json` declares a pool on the default branch:
// `git worktree add` towards a folder that is not one of the pool's, an agent launched with its own
// isolated worktree, and EnterWorktree without the path of a copy that exists. Everywhere else: silence.
//
// WHAT IT CANNOT SEE: a `git worktree add` inside a script, an isolation written in an agent's own
// definition or in a saved workflow, a folder only the shell can name. That copy is the sweep's
// (worktree-sweep.mjs): removed once idle when nothing in it exists nowhere else.
//
// stdin:  { tool_name, tool_input, cwd, ... }
// stdout: { hookSpecificOutput: { permissionDecision: "deny", ... } }, or nothing. Exit 0 always.

import { readFileSync } from "node:fs";

/** `[{ dir, path }]` the call creates; a tool that makes a copy by itself names no path. Empty: nothing to judge. */
async function copiesMade(tool, input, cwd) {
  if (tool === "Bash" || tool === "PowerShell" || tool === "Monitor") {
    const { worktreeAdds } = await import("../bin/worktree-pool-command.mjs");
    return worktreeAdds(input.command, cwd, { powershell: tool === "PowerShell" });
  }
  const { asksIsolation } = await import("../bin/worktree-pool-command.mjs");
  const byItself = ((tool === "Agent" || tool === "Task") && input.isolation === "worktree")
    || (tool === "EnterWorktree" && !input.path)
    || (tool === "Workflow" && asksIsolation(input.script));
  return byItself ? [{ dir: cwd, path: null }] : [];
}

/** The size of the pool the call goes around, or null when it may go through. */
async function poolBypassed(copies) {
  const { declaredPool, mainCheckoutOf } = await import("../bin/worktree-sweep.mjs");
  const { slotNumber } = await import("../bin/worktree-settings.mjs");
  for (const { dir, path } of copies) {
    const main = mainCheckoutOf(dir);
    const pool = main && declaredPool(main);
    if (pool?.size && !(path && slotNumber(main, pool, path))) return pool.size;
  }
  return null;
}

try {
  const payload = JSON.parse(readFileSync(0, "utf8") || "{}");
  const copies = await copiesMade(payload.tool_name, payload.tool_input || {}, payload.cwd || process.cwd());
  const size = copies.length ? await poolBypassed(copies) : null;
  if (size) {
    const { command } = await import("../bin/worktree-pool.mjs");
    const agent = ["Agent", "Task", "Workflow"].includes(payload.tool_name);
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason:
          `This repository keeps ${size} working ${size === 1 ? "copy" : "copies"}, a number fixed in .castalie/worktrees.json, and reuses them: no other is created.\n\n`
          + `Take a free one, put on the default branch and held by this session; the command prints its path:\n  ${command("take --for \"<what it is for>\"")}\n\n`
          + (agent ? "For an agent: take the copy first, launch the agent without isolation, and name that path in its brief as the only folder it writes in.\n\n" : "")
          + `Once its work is pushed, give it back by the full number that command printed (3-k3f9):\n  ${command("give-back <number>")}\n\n`
          + "When all are taken, the first command says who holds each.",
      },
    }));
  }
} catch { /* a guard that fails costs the turn nothing */ }
process.exitCode = 0;
