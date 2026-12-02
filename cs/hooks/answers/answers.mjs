// The answer to a decision this session filed, as its agent reads it.
//
// Nothing here draws: a decision is read and answered on its Castalie page. This is what brings
// the answer back: which decision a `decision_create` filed, and the notice the model reads at
// the person's next prompt once that decision is settled.

import { fieldOf } from "../where/reader.mjs";

/**
 * Where the decisions this copy's sessions filed wait to be told back, once settled. Scoped to the
 * working copy: one server alias names a different workspace in each repository.
 */
export const STORE_FILED_KEY = (root) => `decisions/filed/${root}`;

/** A filed decision nobody settled within this long is no longer watched for. */
export const FILED_HORIZON_MS = 7 * 86_400_000;

/** What reading the filed decisions may add to a prompt's start; past it, the prompt goes as typed. */
export const NOTICE_DEADLINE_MS = 4_000;

/** The statuses a filed decision has left the inbox for: its asker has something to read. */
export const SETTLED_STATUSES = new Set(["answered", "applied", "cancelled", "superseded"]);

/** One field, in the two spellings a workspace may answer it in. */
const pick = (record, snake) =>
  fieldOf(record, snake, snake.replace(/(^|_)([a-z])/g, (_, __, letter) => letter.toUpperCase()));

/** A whole number, or null. */
const idOf = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

/** A string, trimmed, or null. */
const textOf = (value) => {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? null : text;
};

/**
 * The decision a `decision_create` of this session filed, from what it answered. Null for any
 * other call, a refusal, or an answer that names no decision.
 *
 * @param {string} tool the tool's full name, `mcp__<server>__<verb>`
 * @param {{ text?: string, isError?: boolean } | undefined} said what the call answered
 * @returns {{ server: string, id: number } | null}
 */
export function filedOf(tool, said) {
  const match = /^mcp__(.+?)__decision_create$/.exec(String(tool ?? ""));
  if (!match || !match[1] || !said || said.isError === true || typeof said.text !== "string") return null;
  let body;
  try {
    body = JSON.parse(said.text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || body.success === false) return null;
  const id = idOf(pick(body, "decision_id") ?? pick(body, "id") ?? pick(pick(body, "decision"), "id"));
  return id === null ? null : { server: match[1], id };
}

/**
 * What the notice says of `decision_get`'s answer.
 *
 * @param {any} answer
 */
export function settledOf(answer) {
  const record = pick(answer, "decision") ?? answer;
  const given = pick(record, "answer");
  const confirmed = pick(given, "confirmed");
  return {
    id: idOf(pick(record, "id")),
    title: textOf(pick(record, "title")),
    url: textOf(pick(record, "url")),
    status: textOf(pick(record, "status")),
    answerKind: textOf(pick(record, "answer_kind")) ?? textOf(pick(given, "kind")),
    answer:
      given && typeof given === "object"
        ? {
            optionTitle: textOf(pick(given, "option_title")),
            text: textOf(pick(given, "text_md")),
            effect: textOf(pick(given, "effect")),
            isUnconfirmed: confirmed === false || confirmed === "false",
          }
        : null,
  };
}

/**
 * What the model reads beside the person's next prompt, once a decision it filed is settled.
 *
 * @param {ReturnType<typeof settledOf>} decision
 * @returns {string}
 */
export function settledNotice(decision) {
  const name = `« ${decision.title ?? `decision ${decision.id}`} » (decision ${decision.id}${decision.url ? `, ${decision.url}` : ""})`;
  const lines = [`Castalie: the decision this session filed, ${name}, is now ${decision.status ?? "settled"}.`];
  const answer = decision.answer;
  if (answer !== null) {
    if (decision.answerKind === "decide_yourself") {
      lines.push("They answered « Décide-toi »: it was yours to settle. Decide it yourself now, write what you chose and why, and never ask it again.");
    }
    if (answer.optionTitle) lines.push(`Option chosen: « ${answer.optionTitle} »${answer.effect ? ` (effect: ${answer.effect})` : ""}.`);
    if (answer.text) lines.push(`The person's words, which count over the option: ${answer.text}`);
    if (answer.isUnconfirmed) {
      lines.push("They took the recommendation without opening the 250- or 500-word description: confirm it with them in this turn before acting on it.");
    }
  }
  lines.push(
    decision.status === "answered"
      ? `Pick the work back up with this answer as the instruction, as \`decision-resume ${decision.id}\` says, then \`decision_mark_applied\`.`
      : `Read it with \`decision_get(${decision.id})\` before going on.`,
  );
  return lines.join("\n");
}
