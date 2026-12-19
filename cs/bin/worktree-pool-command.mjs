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
 * The variables a command line can be followed through. A value is known only while it is certain: written
 * there as one plain word, or the session's own when the command never set that name. Set any other way (a
 * loop, `read`, `+=`, what a command prints) it is unknown, and a folder named by it is unknown too.
 */
function variablesOf(powershell, cwd) {
  const known = new Map(), lost = new Set();
  // PowerShell ignores case, and its `$env:PATH` is another variable than `$path`. Bash has one kind.
  const key = (name, scope) => (powershell ? `${/^env$/i.test(scope || "") ? "env:" : ""}${name.toLowerCase()}` : name);
  const has = (name, scope) => known.has(key(name, scope));
  const get = (name, scope) => {
    if (has(name, scope)) return known.get(key(name, scope));
    if (lost.has(key(name, scope))) return undefined;
    if (powershell) return key(name, scope).startsWith("env:") ? process.env[name] : undefined;
    return Object.keys(process.env).includes(name) ? process.env[name] : undefined;   // exact case, on Windows too
  };
  /** A word with the variables it names replaced, or null when one of them, or a command's output, is unknown. */
  const expand = (word) => {
    const text = word.replace(/\$(?:(\w+):(?=\w))?(?:\{(?:(\w+):)?(\w+)\}|(\w+))/g, (all, scope, inner, a, b) => get(a ?? b, scope ?? inner) ?? all);
    return /[$`]/.test(text) ? null : text;
  };
  const set = (name, written, scope) => {
    const value = written === null ? null : expand(written);
    if (value === null) { known.delete(key(name, scope)); lost.add(key(name, scope)); } else known.set(key(name, scope), value);
  };
  const at = (dir) => { if (dir === null) set("PWD", null); else known.set(key("PWD"), dir); };
  set("HOME", homedir());
  at(cwd);
  set("USERPROFILE", homedir(), "env");
  return { set, has, expand, at };
}

/**
 * A folder as the shell spelled it, for Node: `~`, a variable whose value is certain, Git Bash's `/d/…`
 * on Windows. Null when only the shell knows it, and for a network folder: the hook reads a command
 * nobody has approved yet, and looking at the folder would already open a connection to its server.
 */
function folder(word, dir, variables, platform) {
  if (word === undefined) return null;
  let path = variables.expand(word)?.replace(/^~(?=$|[\\/])/, () => homedir());
  if (path === undefined || /[*?]/.test(path)) return null;
  if (/^[\\/]{2}/.test(path) && !/^[\\/]{2}/.test(dir || "")) return null;
  if (platform === "win32") path = path.replace(/^\/([a-zA-Z])(?=$|\/)/, "$1:/");
  if (isAbsolute(path)) return resolve(path);
  return dir === null ? null : resolve(dir, path);
}

/** PowerShell's `$x`, `${x}`, `$env:X`, `[type]$x`, `$x.member`, alone or glued to its operator: type, scope, name, member, operator, rest. */
const ASSIGNED = /^(\[[^\]\s]*\]+)?\$\{?(?:(\w+):)?(\w+)\}?((?:\.\w+|\[[^\]\s]*\])+)?(?:((?:\+|-|\*|\/|%|\?\?)?=)(.*))?$/s;

/** Takes the assignments off the front of a PowerShell command, noting what they set. Returns the command left to read. */
function afterAssignments(words, variables) {
  // `$a, $b = …`: each takes a part of what follows.
  const equals = words.indexOf("=");
  const names = equals > 0 ? words.slice(0, equals).join(" ").split(/[\s,]+/) : [];
  if (names.length > 1 && names.every((w) => /^\$\{?(?:\w+:)?\w+\}?$/.test(w))) {
    for (const w of names) { const [, scope, name] = /(?:(\w+):)?(\w+)\}?$/.exec(w); variables.set(name, null, scope); }
    return words.slice(equals + 1);
  }
  const counted = /^(?:\+\+|--)?\$(\w+)(?:\+\+|--)?$/.exec(words.length === 1 ? words[0] : "");
  if (counted && /\+\+|--/.test(words[0])) { variables.set(counted[1], null); return []; }
  let left = words;
  for (let i = 0; i < 20; i++) {
    const set = ASSIGNED.exec(left[0] ?? "");
    const glued = set?.[5] !== undefined;
    const operator = glued ? set[5] : set && /^(?:\+|-|\*|\/|%|\?\?)?=$/.exec(left[1] ?? "")?.[0];
    if (!operator) break;
    const [, type, scope, name, member, , rest] = set;
    left = glued ? [rest, ...left.slice(1)].filter(Boolean) : left.slice(2);
    // `Join-Path a b` is the one command whose answer is read here: it is how PowerShell writes a path.
    if (/^Join-Path$/i.test(left[0] ?? "") && left.length === 3 && !left[1].startsWith("-")) left = [`${left[1]}/${left[2]}`];
    const plain = operator === "=" && !type && !member && left.length === 1;
    if (operator !== "??=" || !variables.has(name, scope)) variables.set(name, plain ? left[0] : null, scope);
    if (plain) return [];
  }
  return left;
}

const LEADING = /^(?:sudo|env|command|exec|time|nohup|then|do|else|if|while|until|!|[A-Za-z_]\w*\+?=.*)$/;
const GIT_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
const ADD_VALUE = new Set(["-b", "-B", "--reason"]);

/** `[{ dir, path }]`: where each call runs, and the folder it creates, null when only the shell knows it. */
export function worktreeAdds(command, cwd, { powershell = false, platform = process.platform, depth = 0 } = {}) {
  // A command that long or that nested is nobody's typing, and reading it must not outlast the hook.
  if (depth > 4 || String(command || "").length > 64_000) return [];
  const found = [];
  const stack = [];
  const variables = variablesOf(powershell, cwd);
  let dir = cwd;   // null once a `cd` went where only the shell knows: what follows is not judged
  for (let all of simpleCommands(command, powershell)) {
    if (powershell) {
      if (all[1] === "in" && /^\$\w+$/.test(all[0])) { variables.set(all[0].slice(1), null); continue; }   // `foreach ($x in …)`
      all = afterAssignments(all, variables);
    } else if (all.every((w, i) => /^[A-Za-z_]\w*\+?=/.test(w) || (i === 0 && /^(?:export|declare|local|typeset|readonly)$/.test(w)))) {
      for (const w of all) { const set = /^(\w+)(\+?)=(.*)$/s.exec(w); if (set) variables.set(set[1], set[2] ? null : set[3]); }
      continue;
    }
    const first = all.findIndex((w) => !LEADING.test(w));
    if (first < 0) continue;
    const words = all.slice(first);
    if (!powershell && /^(?:for|select|read|mapfile|readarray)$/.test(words[0])) {
      for (const name of /^(?:for|select)$/.test(words[0]) ? [words[1]] : words.slice(1)) if (/^[A-Za-z_]\w*$/.test(name ?? "")) variables.set(name, null);
      continue;
    }
    if (/^(?:popd|Pop-Location)$/i.test(words[0])) { dir = stack.pop() ?? null; variables.at(dir); continue; }
    if (/^(?:cd|pushd|chdir|sl|Set-Location|Push-Location)$/i.test(words[0])) {
      if (/^pu/i.test(words[0])) stack.push(dir);
      // Alone, it goes home in Bash; in PowerShell it was cut from the parenthesis that names the folder.
      dir = folder(words.slice(1).find((w) => !w.startsWith("-")) ?? (powershell ? undefined : "~"), dir, variables, platform);
      variables.at(dir);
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
