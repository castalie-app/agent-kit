// What the hand-back reads of a filed decision and says of a settled one: `node --test`.

import assert from "node:assert/strict";
import { test } from "node:test";

import { SETTLED_STATUSES, filedOf, settledNotice, settledOf } from "./answers.mjs";

const CREATE = "mcp__castalie__decision_create";
const said = (body) => ({ text: JSON.stringify(body) });
const read = (fields) => settledOf({ success: true, decision: { id: 77, title: "Which number?", url: "https://acme.castalie.app/decisions/77", ...fields } });

test("a filed decision is read from what decision_create answered, in either spelling", () => {
  assert.deepEqual(filedOf(CREATE, said({ success: true, decision_id: 90 })), { server: "castalie", id: 90 });
  assert.deepEqual(filedOf("mcp__benedic__decision_create", said({ decision: { id: 7 } })), { server: "benedic", id: 7 });
  assert.deepEqual(filedOf(CREATE, said({ Success: true, DecisionId: 3 })), { server: "castalie", id: 3 });
});

test("a refusal, another verb or an unreadable answer files nothing", () => {
  assert.equal(filedOf(CREATE, said({ success: false, error: "title_not_a_question" })), null);
  assert.equal(filedOf(CREATE, { text: '{"decision_id":3}', isError: true }), null);
  assert.equal(filedOf("mcp__castalie__decision_answer", said({ success: true, decision_id: 3 })), null);
  assert.equal(filedOf(CREATE, { text: "not json" }), null);
  assert.equal(filedOf(CREATE, undefined), null);
});

test("an answered decision says its option, the person's words and how to resume", () => {
  const notice = settledNotice(read({ status: "answered", answer: { option_title: "A relay", effect: "continue", text_md: "Northwind only." } }));
  assert.match(notice, /is now answered/);
  assert.match(notice, /« A relay » \(effect: continue\)/);
  assert.match(notice, /Northwind only\./);
  assert.match(notice, /decision-resume 77/);
});

test("« Décide-toi » is the agent's to settle, and an unread recommendation is confirmed first", () => {
  assert.match(settledNotice(read({ status: "answered", answer_kind: "decide_yourself", answer: {} })), /never ask it again/);
  assert.match(settledNotice(read({ status: "answered", answer: { option_title: "A", confirmed: false } })), /confirm it with them/);
});

test("a cancelled decision is settled and is read before going on, a pending one is not", () => {
  assert.ok(SETTLED_STATUSES.has("cancelled") && !SETTLED_STATUSES.has("pending"));
  assert.match(settledNotice(read({ status: "cancelled", answer: null })), /decision_get\(77\)/);
});
