// The `git worktree add` calls a shell command makes, read without running it, for the pool's guard hook.
//
// Best effort on purpose: it reads the commands a session types, not every way a shell can hide one. A
// mention inside a quoted string, a commit message or a heredoc is not a call, and must never be refused.

import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

/** The text of heredocs and here-strings is data: cut out, so nothing in it reads as a command. */
function withoutHeredocs(command, powershell) {
  if (powershell) return command.replace(/@(['"])[^\S\n]*\n[\s\S]*?\n\1@/g, "''").replace(/<#[\s\S]*?#>/g, " ");
  const kept = [];
  const ends = [];   // the delimiters still open, in order: `cat <<A <<B`
  for (const line of command.split("\n")) {
    if (ends.length) { if (line.trim() === ends[0]) ends.shift(); continue; }
    kept.push(line);
    for (const m of line.matchAll(/(?<!<)<<-?[ \t]*(?:\\([\w-]+)|(["']?)([\w-]+)\2)/g)) ends.push(m[1] ?? m[3]);
  }
  return kept.join("\n");
}

/** Words grouped by simple command: split on `;`, `&`, `|`, newlines, braces and parentheses outside quotes. */
export function simpleCommands(command, powershell = false) {
  const text = withoutHeredocs(String(command || "").replace(/\r\n/g, "\n"), powershell);
  const escape = powershell ? "`" : "\\";
  const commands = [];
  let words = [], word = null;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === escape) {
      const next = text[++i];
      if (next === "\n") endWord(); else if (next !== undefined) word = (word ?? "") + next;
    } else if (c === "'" || c === "\"") {
      word ??= "";
      for (i++; i < text.length && text[i] !== c; i++) {
        if (c === "\"" && text[i] === escape && (powershell || /["\\$`]/.test(text[i + 1] ?? ""))) i++;
        word += text[i] ?? "";
      }
    } else if (c === "#" && word === null) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (/[;&|\n()]/.test(c) || (/[{}]/.test(c) && word === null)) endCommand();
    else if (/\s/.test(c)) endWord();
    else word = (word ?? "") + c;
  }
  endCommand();
  return commands;
}

/**
 * A folder as the shell spelled it, for Node: `~`, a variable the same command or the session set, Git Bash's `/d/…`
 * on Windows. Null when only the shell knows it, and for a network folder: the hook reads a command
 * nobody has approved yet, and looking at the folder would already open a connection to its server.
 */
function folder(word, dir, variables, platform) {
  if (word === undefined) return null;
  let path = word.replace(/\$(env:)?(?:\{(\w+)\}|(\w+))/gi, (all, env, a, b) => variables.get(variables.key(a ?? b)) ?? variables.session(a ?? b, env) ?? all).replace(/^~(?=$|[\\/])/, () => homedir());
  if (/[$`*?]/.test(path)) return null;
  if (/^[\\/]{2}/.test(path) && !/^[\\/]{2}/.test(dir || "")) return null;
  if (platform === "win32") path = path.replace(/^\/([a-zA-Z])(?=$|\/)/, "$1:/");
  if (isAbsolute(path)) return resolve(path);
  return dir === null ? null : resolve(dir, path);
}

const LEADING = /^(?:sudo|env|command|exec|time|nohup|then|do|else|if|while|until|!|[A-Za-z_]\w*=.*)$/;
/** PowerShell's `$x`, `${x}`, `$env:X`, `[type]$x`, `$x.member`, alone or glued to its operator: type, name, member, operator, rest. */
const ASSIGNED = /^(\[[^\]\s]*\]+)?\$\{?(?:\w+:)?(\w+)\}?((?:\.\w+|\[[^\]\s]*\])+)?(?:((?:\+|\?\?)?=)(.*))?$/s;
const GIT_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
const ADD_VALUE = new Set(["-b", "-B", "--reason"]);

/** `[{ dir, path }]`: where each call runs, and the folder it creates, null when only the shell knows it. */
export function worktreeAdds(command, cwd, { powershell = false, platform = process.platform, depth = 0 } = {}) {
  // A command that long or that nested is nobody's typing, and reading it must not outlast the hook.
  if (depth > 4 || String(command || "").length > 64_000) return [];
  const found = [];
  const stack = [];
  const variables = new Map();
  variables.key = (name) => (powershell ? name.toLowerCase() : name);
  for (const [name, value] of [["HOME", homedir()], ["USERPROFILE", homedir()], ["PWD", cwd]]) variables.set(variables.key(name), value);
  // The session's own variables, unless the command gives the name a value this reading cannot know.
  // Names are compared without their case: at worst one more command is not judged.
  const assigned = new Set();
  const looped = new Set();   // given by a loop, a `read`: never a value written here, even one set before
  for (const m of String(command).matchAll(/\b(?:for|foreach|read|declare|local|typeset|mapfile|readarray)\b([^;&|\n]*)/gi)) {
    for (const word of m[1].match(/\w+/g) || []) { assigned.add(word.toLowerCase()); looped.add(word.toLowerCase()); }
  }
  // A variable is worth a folder only while its value is certain: one plain word, set by `=`. Any other way
  // of setting it makes it unknown, and a command run in an unknown folder is not judged.
  const record = (name, value) => {
    if (value === null || looped.has(name.toLowerCase())) variables.delete(variables.key(name));
    else variables.set(variables.key(name), value);
  };
  for (const m of String(command).matchAll(/\$\{?(?:\w+:)?(\w+)\}?\s*(?:\+|\?\?)?=(?!=)/g)) assigned.add(m[1].toLowerCase());
  // Two shells, two spellings: `$NAME` in Bash, in its exact case, `$env:NAME` alone in PowerShell.
  variables.session = (name, env) => (!assigned.has(name.toLowerCase()) && (powershell ? !!env : !env && Object.keys(process.env).includes(name)) ? process.env[name] : undefined);
  let dir = cwd;   // null once a `cd` went where only the shell knows: what follows is not judged
  for (let all of simpleCommands(command, powershell)) {
    // `$x = 'a'` sets a variable; `$null = git …`, `$x=git …` run a command and keep what it prints.
    for (let i = 0; powershell && i < 20; i++) {
      const set = ASSIGNED.exec(all[0] ?? "");
      const glued = set?.[4] !== undefined;
      const operator = glued ? set[4] : set && /^(?:\+|\?\?)?=$/.exec(all[1] ?? "")?.[0];
      if (!operator) break;
      all = glued ? [set[5], ...all.slice(1)].filter(Boolean) : all.slice(2);
      const plain = operator === "=" && !set[1] && !set[3] && all.length === 1;
      record(set[2], plain ? all[0] : null);
      if (plain) all = [];
    }
    if (all.every((w, i) => /^[A-Za-z_]\w*=/.test(w) || (i === 0 && w === "export"))) {
      for (const w of all) if (w.includes("=")) record(w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1));
      continue;
    }
    const first = all.findIndex((w) => !LEADING.test(w));
    if (first < 0) continue;
    const words = all.slice(first);
    if (/^(?:popd|Pop-Location)$/i.test(words[0])) { dir = stack.pop() ?? null; continue; }
    if (/^(?:cd|pushd|chdir|sl|Set-Location|Push-Location)$/i.test(words[0])) {
      if (/^pu/i.test(words[0])) stack.push(dir);
      dir = folder(words.slice(1).find((w) => !w.startsWith("-")) ?? "~", dir, variables, platform);
      continue;
    }
    // A shell started on a command line: that line is read in its turn.
    const shell = /^(?:.*[\\/])?(?:(ba|z|da)?sh|(pwsh|powershell))(?:\.exe)?$/i.exec(words[0]);
    if (shell) {
      const at = words.findIndex((w) => (shell[2] ? /^-c(?:ommand)?$/i : /^-\w*c$/).test(w));
      if (at > 0 && words[at + 1] && dir !== null) {
        found.push(...worktreeAdds(shell[2] ? words.slice(at + 1).join(" ") : words[at + 1], dir, { powershell: !!shell[2], platform, depth: depth + 1 }));
      }
      continue;
    }
    if (!/^(?:.*[\\/])?git(?:\.exe)?$/i.test(words[0])) continue;
    let at = all.slice(0, first).some((w) => w.startsWith("GIT_DIR=")) ? null : dir, i = 1;
    for (; i < words.length && words[i].startsWith("-"); i++) {
      if (words[i] === "-C") at = folder(words[i + 1], at, variables, platform);
      if (words[i].startsWith("--git-dir")) at = null;   // another repository than the folder's
      if (GIT_VALUE.has(words[i])) i++;
    }
    if (words[i] !== "worktree" || words[i + 1] !== "add" || at === null) continue;
    let path;
    for (i += 2; i < words.length; i++) {
      if (ADD_VALUE.has(words[i])) i++;
      else if (!words[i].startsWith("-")) { path = words[i]; break; }
    }
    if (path === undefined) continue;   // with no folder named, git creates nothing
    found.push({ dir: at, path: folder(path, at, variables, platform) });
  }
  return found;
}

/** Whether a workflow script gives an agent its own worktree: the property itself, not a comment or a prompt naming it. */
export function asksIsolation(script) {
  const text = String(script || "");
  let code = "";   // the script without its comments, each string replaced by a mark
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") { while (i + 1 < text.length && text[i + 1] !== "\n") i++; continue; }
    if (c === "/" && text[i + 1] === "*") { const end = text.indexOf("*/", i + 2); i = end < 0 ? text.length : end + 1; continue; }
    if (c !== "'" && c !== "\"" && c !== "`") { code += c; continue; }
    let value = "";
    for (i++; i < text.length && text[i] !== c; i++) { if (text[i] === "\\") i++; value += text[i] ?? ""; }
    if (value === "worktree" && /\bisolation\s*:\s*$/.test(code.slice(-40))) return true;
    code += value === "isolation" ? "isolation" : "\u0001";
  }
  return false;
}
