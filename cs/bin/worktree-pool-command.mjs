// The `git worktree add` calls a shell command makes, read without running it, for the pool's guard hook.
//
// Best effort on purpose: it reads the commands a session types, not every way a shell can hide one. A
// mention inside a quoted string, a commit message or a heredoc is not a call, and must never be refused.

import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

/** The text of heredocs and here-strings is data: cut out, so nothing in it reads as a command. */
function withoutHeredocs(command, powershell) {
  if (powershell) return command.replace(/@(['"])[^\S\n]*\r?\n[\s\S]*?\r?\n\1@/g, "''");
  return command.replace(/<<-?[ \t]*(["']?)([\w-]+)\1([^\n]*)\n(?:[\s\S]*?\n)?[ \t]*\2[ \t]*(?=\r?\n|$)/g, "$3");
}

/** Words grouped by simple command: split on `;`, `&`, `|`, newlines, braces and parentheses outside quotes. */
export function simpleCommands(command, powershell = false) {
  const text = withoutHeredocs(String(command || ""), powershell).replace(/\r\n/g, "\n");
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

/** A folder as the shell spelled it, for Node: `~`, and Git Bash's `/d/…` on Windows. Null when only the shell knows it. */
function folder(word, dir, platform) {
  if (word === undefined || /[$`*?]/.test(word)) return null;
  let path = word.replace(/^~(?=$|[\\/])/, () => homedir());
  if (platform === "win32") path = path.replace(/^\/([a-zA-Z])(?=$|\/)/, "$1:/");
  return isAbsolute(path) ? resolve(path) : resolve(dir, path);
}

const LEADING = /^(?:sudo|env|command|exec|time|nohup|then|do|else|if|while|until|!|[A-Za-z_]\w*=.*)$/;
const GIT_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
const ADD_VALUE = new Set(["-b", "-B", "--reason"]);

/** `[{ dir, path }]`: where each call runs, and the folder it creates, null when only the shell knows it. */
export function worktreeAdds(command, cwd, { powershell = false, platform = process.platform } = {}) {
  const found = [];
  let dir = cwd;
  for (const all of simpleCommands(command, powershell)) {
    const first = all.findIndex((w) => !LEADING.test(w));
    if (first < 0) continue;
    const words = all.slice(first);
    if (/^(?:cd|pushd|chdir|sl|Set-Location|Push-Location)$/i.test(words[0])) {
      dir = folder(words.slice(1).find((w) => !w.startsWith("-")), dir, platform) ?? dir;
      continue;
    }
    if (!/^(?:.*[\\/])?git(?:\.exe)?$/i.test(words[0])) continue;
    let at = dir, i = 1;
    for (; i < words.length && words[i].startsWith("-"); i++) {
      if (words[i] === "-C") at = folder(words[i + 1], at, platform) ?? at;
      if (GIT_VALUE.has(words[i])) i++;
    }
    if (words[i] !== "worktree" || words[i + 1] !== "add") continue;
    let path;
    for (i += 2; i < words.length; i++) {
      if (ADD_VALUE.has(words[i])) i++;
      else if (!words[i].startsWith("-")) { path = words[i]; break; }
    }
    if (path === undefined) continue;   // with no folder named, git creates nothing
    found.push({ dir: at, path: folder(path, at, platform) });
  }
  return found;
}
