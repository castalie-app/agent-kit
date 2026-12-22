#!/usr/bin/env node
// The kit's shared conventions, in EVERY session — not only the turns a skill closes.
//
// `instructions/shared-conventions.md` is the one source of what every project shares; every skill that hands
// back reads it. A turn that runs no skill read nothing: each host repository then carried its
// own copy of the rules in its CLAUDE.md, or a pointer the agent never followed, or nothing at
// all — three repositories of one team ended their turns three different ways, and a correction
// made in one reached neither of the others.
//
// So the plugin hands the rules to the session itself, at its start and again after a compaction,
// as context. It prints nothing to the person: this is not a session that speaks at its opening,
// it is the convention being in force before the first reply. The host's CLAUDE.md keeps at most a
// line saying where the convention lives.
//
// It never blocks a session: a missing or unreadable file injects nothing and exits 0.

import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = join(here, "..").replaceAll("\\", "/");
const source = join(here, "..", "instructions", "shared-conventions.md");
// The common CLAUDE.md (which work goes to which skill) rides along: a project's
// `@~/.claude/castalie/CLAUDE-commun.md` import loads only once someone approved the project's
// external imports, and is skipped in silence until then.
const common = join(here, "..", "instructions", "common-claude-md.md");

function commonSection() {
  try {
    const text = readFileSync(common, "utf8").replace(/\r\n/g, "\n");
    // The table alone: the paragraphs under it say what the core's own sections already say.
    const table = text.match(/^## Which work goes to which skill\n\n(?:\|.*\n?)+/m);
    return table ? "\n\n" + table[0].trim() : "";
  } catch { return ""; }
}

/**
 * What Claude Code lets a hook inject. Longer, and the session gets a file path and a 2,000-character
 * preview it is never asked to open: from 1 to 22 December 2026, 638 sessions of one workstation were
 * handed the conventions that way and 65 read them. `scripts/validate.mjs` holds the core under it.
 */
export const HOOK_CAP = 10_000;

/** What the hook prints, or null when there is nothing to inject. */
export function conventionsOutput() {
  const text = readFileSync(source, "utf8").replace(/\r\n/g, "\n");
  const start = text.indexOf("## The two rules, verbatim");
  if (start >= 0) {
    const body = text.slice(start).trim();
    const context = "The Castalie kit's shared conventions (instructions/shared-conventions.md), "
      + "in force in every session of every project that uses it, inside a skill or not. "
      + `The files they name are in ${pluginRoot}/instructions/.\n\n` + body
      + commonSection();
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context },
    });
  }
  return null;
}

// Compared by name: a plugin folder reached through a junction has two paths and one name.
if (basename(process.argv[1] ?? "") === "shared-conventions.mjs") {
  try {
    const output = conventionsOutput();
    if (output) process.stdout.write(output);
  } catch {
    // Nothing to inject; the session starts as it would have.
  }
}
