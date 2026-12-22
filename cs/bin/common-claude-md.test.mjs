// The kit keeps its common CLAUDE.md at one fixed path, rewritten only when it changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncCommonClaudeMd, targetPath, SOURCE } from "../hooks/common-claude-md.mjs";

const home = () => mkdtempSync(join(tmpdir(), "cs-common-"));

test("the path never carries a version", () => {
  assert.equal(targetPath("/h").replace(/\\/g, "/"), "/h/.claude/castalie/CLAUDE-commun.md");
});

test("a first session writes the copy", () => {
  const target = targetPath(home());
  assert.equal(syncCommonClaudeMd({ target }), "written");
  assert.equal(readFileSync(target, "utf8"), readFileSync(SOURCE, "utf8"));
});

test("an unchanged copy is left alone", () => {
  const target = targetPath(home());
  syncCommonClaudeMd({ target });
  const before = statSync(target).mtimeMs;
  assert.equal(syncCommonClaudeMd({ target }), "same");
  assert.equal(statSync(target).mtimeMs, before);
});

test("a copy edited by hand is put back", () => {
  const target = targetPath(home());
  syncCommonClaudeMd({ target });
  writeFileSync(target, "edited");
  assert.equal(syncCommonClaudeMd({ target }), "written");
  assert.equal(readFileSync(target, "utf8"), readFileSync(SOURCE, "utf8"));
});

test("the common file routes every code to a skill", () => {
  const text = readFileSync(SOURCE, "utf8");
  for (const skill of ["feature-implement", "bug-fix", "feature-single-deliverable", "ship"]) {
    assert.match(text, new RegExp(`/cs:${skill}`));
  }
});

test("the injected conventions fit under the cap Claude Code puts on a hook", async () => {
  const { conventionsOutput, HOOK_CAP } = await import("../hooks/shared-conventions.mjs");
  const context = JSON.parse(conventionsOutput()).hookSpecificOutput.additionalContext;
  assert.ok(context.length < HOOK_CAP, `${context.length} characters`);
  for (const heading of ["The two rules, verbatim", "Work you hand off", "Nobody is contacted unless the owner named the contact"]) {
    assert.ok(context.includes(`## ${heading}`), heading);
  }
});

test("the session's injected context carries the table, even without the import", async () => {
  const { conventionsOutput } = await import("../hooks/shared-conventions.mjs");
  const context = JSON.parse(conventionsOutput()).hookSpecificOutput.additionalContext;
  assert.match(context, /## Which work goes to which skill/);
  assert.match(context, /\/cs:feature-implement/);
});
