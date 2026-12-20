#!/usr/bin/env node
// SessionStart: keep the copy of the kit's common CLAUDE.md at ONE path that never changes,
// `~/.claude/castalie/CLAUDE-commun.md`, so a project's CLAUDE.md imports it with a single line
// (`@~/.claude/castalie/CLAUDE-commun.md`) valid for every project and every kit version.
//
// The plugin's own folder carries its version in its path, so a project could not import it
// directly; a table copied into each project's CLAUDE.md went stale the day the kit moved.
// Written only when the content differs. Prints nothing, never blocks a session: without the kit,
// the file is simply absent and Claude Code skips the import.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const SOURCE = join(here, "..", "instructions", "common-claude-md.md");

// `~` in a CLAUDE.md import is the home folder, whatever CLAUDE_CONFIG_DIR says.
export function targetPath(home = homedir()) {
  return join(home, ".claude", "castalie", "CLAUDE-commun.md");
}

/** 'written' | 'same' */
export function syncCommonClaudeMd({ source = SOURCE, target = targetPath() } = {}) {
  const text = readFileSync(source, "utf8");
  if (existsSync(target) && readFileSync(target, "utf8") === text) return "same";
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  return "written";
}

// Compared by name: a plugin folder reached through a junction has two paths and one name.
if (basename(process.argv[1] ?? "") === "common-claude-md.mjs") {
  try { syncCommonClaudeMd(); } catch { /* the session starts as it would have */ }
}
