#!/usr/bin/env node
// SessionStart — everything the kit does when a session opens, in ONE process.
//
// Claude Code waits for every SessionStart hook before it reads the first prompt, so what this
// costs is paid in front of a person. There were four hooks, hence four Node processes started at
// once: one second on a busy workstation, ten to forty on a saturated one, for work that takes a
// few milliseconds (measured on 2 December 2026). The parts stay where they are, each with its own
// reason at the head of its file; this one only plays them.
//
// The conventions come first: they are what the session needs. The others say nothing.

import { keepThisSessionsOnly } from "./bg-work.mjs";
import { conventionsOutput } from "./shared-conventions.mjs";
import { enableAutoContinue } from "./auto-continue-default.mjs";
import { quietPowerShell } from "./powershell-quiet.mjs";
import { syncCommonClaudeMd } from "./common-claude-md.mjs";

let input = "";
const play = () => {
  try { const output = conventionsOutput(); if (output) process.stdout.write(output); } catch { /* nothing to inject */ }
  try { keepThisSessionsOnly(JSON.parse(input)); } catch { /* the row keeps what it had */ }
  try { enableAutoContinue(); } catch { /* the session starts as it would have */ }
  try { quietPowerShell(); } catch { /* likewise */ }
  try { syncCommonClaudeMd(); } catch { /* a project's import is then skipped */ }
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("error", () => { play(); process.exit(0); });
process.stdin.on("end", () => { play(); process.exitCode = 0; });
