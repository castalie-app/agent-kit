---
name: delivery-latency
description: "Once a month, measure how long a correct change takes from the merge queue to production and how long each test stage costs, then bring it back under its targets with one method only — a gate that runs only what the diff reaches, a barrier of fast tests before each release, slow and never-red tests at night, one retry before blaming a change, and no test deleted without proof. Detects the stack and the delivery chain; unattended-safe; `--install` proposes the monthly pass. Fires on « délai de livraison », « la porte est trop lente », \"delivery latency\", \"our CI is too slow\"."
---

# delivery-latency — keep the road to production short

**In short.** `/cs:delivery-latency [--measure-only] [--install]` reads last month's merges, gate
runs and releases, and answers four numbers: how long a correct change waits from the moment it is
queued to the moment production serves it, how long each stage takes, why changes were refused, and
which tests cost the most. When a target is missed it corrects with the method below — and only that
method — in **one pull request per pass**, measured before and after, shipped through the host's own
merge and release path. What a pass cannot settle becomes a ticket; a choice that belongs to a person
becomes a Castalie decision. Unattended-safe (`scheduled-run`): it never asks a question.
`--install` proposes the monthly pass and creates it only on the person's formal answer.

Why it exists. A test suite only grows, and every test someone adds to the gate is paid by every
change that follows, for ever. Nobody decides that the road to production got slow: it happens one
reasonable test at a time, and the team notices the day a one-line fix takes an hour. Agents make it
worse in both directions — they ship many small changes, so latency multiplies, and they write tests
generously. The cure is not fewer tests. It is **stages**: each test runs where its price is worth
paying, and its history decides where that is.

## Arguments

- `--measure-only` — sections 1 to 3 and the report; nothing is changed, no pull request.
- `--install` — propose the monthly pass (§ Install). Nothing else runs.

## 0. The host's binding, then what the repository says by itself

Read the host's rules as every delivery skill does
(`${CLAUDE_PLUGIN_ROOT}/instructions/host-instructions.md`): a marker naming `delivery-latency`
points at the file that says, for this host:

- **the queue and the release** — where a change is queued (a label, a merge queue, a command) and
  where a release is recorded (a log, the forge's deployments, the build an address serves);
- **the stages** — the command or workflow of the PR gate, of the pre-release barrier, of the
  night run, and the files their per-test results land in;
- **the test history** — where each test's past outcomes are kept, if anywhere;
- **the categories** — the names the project gives to slow, night-only and timing-sensitive tests
  (default `Slow`, `Qa`, `TimingSensitive`);
- **the targets**, when they differ from the defaults (§ 3);
- **the tracker** for a ticket, and who answers a decision.

**No marker names you**: find it out, and say in the report what you found and what you assumed.

- **The stack.** Read the test projects, never a file name alone: `*.csproj` referencing xUnit, NUnit
  or MSTest; `package.json` with Jest, Vitest or Playwright; `pytest.ini`, `pyproject.toml` or
  `conftest.py`; `go.mod` with `_test.go` files; Gradle or Maven with JUnit. Several stacks in one
  repository is normal: measure each.
- **The delivery chain.** The forge's workflows (`.github/workflows/`, `.gitlab-ci.yml`,
  `azure-pipelines.yml`, `Jenkinsfile`): which ones run on a pull request, which one deploys, on what
  event. A local delivery script — a « gate » or « release » script run from a workstation — counts
  as the chain when the instruction file says changes ship that way. Read the `on:` block, the job's
  command and its test filter; a workflow named `deploy` that only runs tests is a test run.
- **What production serves.** A health or version endpoint that names the commit is the only proof a
  release landed; a green deployment job is not one.

A chain you cannot read — a private runner, a release done by hand — is said in the report, and the
pass measures what it can see.

## 1. Measure last month

The window is the previous calendar month, in the workspace's time zone. Figures, never adjectives.
Each figure says its source and how many changes it covers.

1. **Latency of a correct change**, queued → served in production: median, 90th percentile, maximum.
   *Correct* means the change was not refused for a real fault on the way; a change refused for
   instability is counted, and its lost time is the point. The queue time is when the change was
   queued (label, merge-queue entry, gate start), not when it was opened: review is not delivery.
   The end is the first release whose served commit contains it.
2. **Each stage's duration**: PR gate, pre-release barrier, build and deploy — median and maximum,
   and the share of the latency each one takes. Waiting in a queue is a stage too.
3. **Refusals, by cause**: a real fault (the test fails again on retry, and the change caused it), an
   instability (it passed on retry, or failed on an untouched path), an infrastructure failure (the
   runner, the network, a full disk). Count each and the time each cost.
4. **The slowest tests and test classes** (or files, modules, packages — the stack's unit) of the
   gate and the barrier: the 30 slowest tests and the 15 slowest classes, each with its duration
   and its category.
5. **Each test's history**: failure episodes (a test red on consecutive runs is one episode), reds
   that turned green on retry, and the number of distinct days it ran. Read it from the host's history
   store; without one, from the per-test result files the stages keep (TRX, JUnit XML, pytest
   `--junitxml`, `go test -json`, the forge's artifacts) as far back as they go.

**No per-test history at all** is the first finding, before any other: without it, « never red »
cannot be proved, and § 4's main lever is closed. The pass's correction is then to make the gate and
the barrier record, per test and per run: the test's full name, its outcome, its duration, whether it
was a retry, the commit and the date. Nothing moves to the night until 30 days of it exist.

Compare with last month's report (the previous run of this task, or the previous pass's pull request)
and give both values.

## 2. The model the pass measures against — stages

| Stage | What runs | When |
|---|---|---|
| **PR gate** | Only the tests the diff reaches: the test projects or packages touched, the test classes touched, and the test classes that name a type the diff changed (cheapest first, within a time budget). **When the analysis has a doubt, everything runs**: a build or CI file changed, a changed file that maps to no project, no merge base, too many changed types to follow. A gate that guesses small is a gate that lets a fault through. A diff of documentation and instructions only runs no test. | Each pull request, before the merge. |
| **Pre-release barrier** | Every fast test on the merged commit: everything but `Slow`, `Qa` and `TimingSensitive`. **Only the newest commit green at the barrier goes to production**, never the head of the branch untested; a red barrier holds the release, never the merges behind it. A barrier red twice in a row on a real red opens a ticket. | Before each release. |
| **Night (or hourly)** | `Slow`, `Qa`, `TimingSensitive` and the never-red tests. **Every red opens a ticket**, or adds to the one still open for that test. | Every night, or every hour when the suite is short. |

Two rules hold across every stage:

- **One retry** of the red tests only, before anyone is blamed. Green on retry is an instability:
  recorded with the test's name, never counted as a red, and the change goes through. Red twice is a
  red. **No retry** when the stage failed outside the tests (build, crash, timeout, a pass with no
  failed test) or when so many tests are red that it is a clean break (twenty is a sound bound); a
  test that did not run again is not recovered.
- **Isolating the fault**: when a train of several changes is red, isolate by groups (halves, then
  halves of the guilty half) on the failing tests only; once the faulty change is found, the rest of
  the train goes through **without a new full run** — the barrier covers what they do together. When
  changes pass alone and fail together, the first one goes alone in the next train.

## 3. The targets

Defaults, which the host's binding may change:

- **10 minutes**, median, from queued to served in production;
- **under 2 minutes of tests** in the PR gate and in the pre-release barrier, each.

A target is green when last month's median holds it. The 90th percentile and the maximum are
reported, never targeted: one bad day is an incident, not a trend.

## 4. Correct — this method and no other

Only when a target is missed, and not under `--measure-only`. **One pull request per pass**, which
says each test it moves and why, and gives the stage's duration before and after, measured on a real
run, not estimated.

1. **A never-red test with no exception goes to `Qa`, at night — the slowest first.** Never-red is
   read on the history: no failure episode in its whole history, over at least 30 days of runs —
   many execution days and no failure means a test is either indispensable or dead, and only the
   exceptions below say which. A test that takes less than 0.2 s stays: moving it saves nothing. An
   instability is never a red: a test that only ever failed and passed on retry is never-red for
   this rule — and it leaves the gate too, under rule 3, until it is fixed.
2. **A slow test that protects load or memory** — a volume, a leak, a timeout under load — goes to
   `Slow`, at night.
3. **An unstable test is fixed at its cause** — a real wait instead of a fake clock, shared static
   state, an order between tests, a port, a race, a measure of the whole process's memory, a network
   call — and the fix is proven by several green runs, some under load; or, when the cause is not found within the pass, it leaves the gate for
   the night with a ticket that names it. `TimingSensitive` is the category for a test whose verdict
   depends on the machine's speed.
4. **Page or browser tests that each start a server** move to one server shared by the class or the
   run.
5. **A gate that is too wide** is targeted better: by test class, and by the classes that name a type
   the diff changed, before by whole project.

**Exceptions — these stay in the gate and the barrier, whatever they cost:**

- the reproduction of a production bug;
- money: billing, payment, pricing, balances;
- access and security: authentication, authorisation, tenancy, secrets;
- data integrity: migrations, deletions, imports, uniqueness;
- a contract with a partner: an API, a file format or a webhook another system depends on;
- a test that was ever really red — red twice, not an instability.

**Never delete a test without proof**: the only deletion is a true duplicate, named in the pull
request next to the test that covers the same case. **A night test that turns red comes back to the
gate**, in the same pull request as its fix or its ticket.

How a category is written depends on the stack — use the one already in the repository first:

| Stack | Mark | Excluded from the gate by |
|---|---|---|
| xUnit | `[Trait("Category", "Qa")]` | `--filter "Category!=Slow&Category!=Qa&Category!=TimingSensitive"` |
| NUnit | `[Category("Qa")]` | the same filter |
| MSTest | `[TestCategory("Qa")]` | `--filter "TestCategory!=Qa&…"` |
| pytest | `@pytest.mark.qa` (declared in `markers`) | `-m "not slow and not qa and not timing_sensitive"` |
| Jest / Vitest | a `*.qa.test.ts` suffix, or a separate project | `testPathIgnorePatterns` / `exclude` |
| Go | `//go:build qa` | the default build, without `-tags qa` |
| JUnit 5 | `@Tag("qa")` | `excludeTags` |

A move to the night is only half done until the night actually runs it: check that the night stage's
filter includes the category, and that its red opens a ticket.

## 5. What a pass does not settle

A machine too small, a stage to redesign, a runner to buy, a target a person wants to change: a
ticket in the host's tracker (search first, comment on the one still open), or, for a choice that
belongs to a person, `mcp__castalie__decision_create` — never a question in the report.

What the pass never does: delete a test without its duplicate; stop or restart a running delivery;
touch a queue, a pull request of another author, or a production database; run the full suite
outside the delivery chain — on a workstation, only the tests it moves.

## 6. The report

In the workspace's language, short:

- first line **GREEN** (targets held) or **RED**;
- a numbered table — `# | measure | this month | target | last month`;
- what was corrected, with the pull request and its before and after;
- the tickets and decisions opened or updated, with their links;
- what was assumed because the host declares nothing (§ 0).

Under `/cs:scheduled-run`, the report is the run's verdict.

## Install

`/cs:delivery-latency --install`, attended. **Creating an agentic scheduled task is a decision the
person makes, formally**: the skill proposes it, never creates it on its own, and never under
`scheduled-run`.

1. `mcp__castalie__scheduled_task_list` → look for a task that already measures this repository's
   delivery latency, whatever its title. Found → say so and stop: never a second task. A different
   setting is proposed as an update, with the same formal question.
2. Ask with the harness's question tool (`AskUserQuestion` under Claude Code), one question: install
   the monthly pass, with its schedule, its workstation and its cost; options **install** and
   **not now**. Plain prose is not a formal answer.
3. Only on **install**: `scheduled_task_create` with the settings below, then print its next run.

| Field | Value |
|---|---|
| `title` | « Keep delivery under 10 minutes » — in the workspace's language |
| `description_md` | « Every month: measures how long a change takes to reach production and what each test stage costs, and brings it back under its targets — slow and never-red tests at night, flaky tests fixed or set aside with a ticket, no test deleted without proof. » — in the workspace's language |
| `cron_expression` | `0 6 3 * *` (the 3rd, 06:00 — after the month's figures are complete) |
| `time_zone` | the workspace's |
| `recommended_model` | `claude-opus-5-5` |
| `recommended_effort` | `medium` |
| `max_duration_minutes` | `90` |
| `workstation_hostname` | the one that holds the delivery chain when it runs on a workstation; empty when the forge runs it |
| `prompt_md` | `Run /cs:delivery-latency in <owner/name>.` followed by the host's binding file when there is one |

**Cost**, said in the question: about 2 to 8 $ a pass at API price — a measuring pass is a few
reads of logs and history; a correcting pass adds one pull request and one real run of the stage it
changes.
