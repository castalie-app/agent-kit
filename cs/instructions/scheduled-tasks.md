# Agentic scheduled tasks — an order written once, played on a schedule by your own workstation

Read by `scheduled-run`, and by whoever writes an agentic scheduled task or installs the launcher
that plays them.

## What an agentic scheduled task is

An **agentic scheduled task** (« tâche planifiée agentique ») is a prompt for an agent with a
schedule, kept by Castalie — not a **scheduled task** (« tâche planifiée »), which is the operating
system's (Task Scheduler, cron, launchd) and starts a script with no agent. It has a five-field cron
expression read in the task's time zone (daylight saving included), a maximum duration (5 to 480
minutes), and the model and effort it recommends. Castalie keeps it, shows it on its screen and
serves it through its MCP verbs, with the same rights on both. A task may also name the workstation
that plays it (`workstation_hostname`, a host name as `workstation_list` reports it, compared
ignoring case); empty, any workstation of the team plays it. A task that needs one machine's local
services — a database, a signed-in browser, a device — names that machine.

Each occurrence produces a **run**. The run carries a copy of the prompt as it stood when the run was
created (`prompt_snapshot_md`), so the history says what was asked that day even after the prompt
changed. A run is due at `scheduled_for` (UTC), held by one workstation under a lease, then closed
with a verdict:

| Label | Rule |
|---|---|
| pending | `outcome` pending, not held |
| running | `outcome` pending, held under a valid lease |
| passed | `passed`, final status other than `human_required` |
| failed | `failed` |
| human_required | final status `human_required`, whatever the outcome |
| skipped | `skipped`, final status other than `human_required` |

Castalie runs nothing in the background. Due runs are materialised when a launcher asks for the next
one, or when somebody opens the agentic scheduled tasks screen or the attention screen. Several missed
occurrences give one run, whose `missed_occurrences` counts them. A scheduled run still pending when
the next occurrence comes due is closed `skipped`, replaced by the next. A run being played blocks
the next one of the same task: two runs of one task never play at once. A run whose last verdict is
failed or human_required, and a task whose oldest due occurrence has gone unplayed for more than 30
minutes, show on the attention screen — the second is the sign that no launcher is running, or, for
a task that names its workstation, that this one is not; the screen names the workstation it waits for.

## Who writes it, who launches it

- **Any person of the workspace, owner or member, creates a task**; a viewer and an automation's
  account do not. The creator is recorded (`created_by_user_id`, `created_by_name`, « Créée par » on
  the sheet) and, with no responsible named, becomes its responsible.
- **Only the workspace owner, the task's creator or its responsible edits, disables or archives
  it.** A scheduled prompt is an order the robot plays alone, with its own rights; it stays with the
  people who answer for it. Handing a task to a colleague is naming them responsible.
- **Its prompt is not screened by Jev**, neither when it is saved nor when it is played (Benoît,
  26 October 2026: Jev refused prompts a person wrote and answers for). The right to write it is the
  guard.
- **Any member, the robot included, may run a task now** (`scheduled_task_run_now`, at once or from
  a given time). It replays a prompt somebody already wrote. Disabling a task stops its schedule, not
  a manual run; an archived task runs no more.

## Who plays it: one of your workstations, never Castalie

Castalie never plays a run. A **launcher** on the team's robot — an always-on workstation nobody
works on, often the one that already plays follow-ups unattended — takes the due runs and starts a
headless session on `/cs:scheduled-run <run_id>` in a working copy of your repository. Never on a
person's own workstation, and never from that person's own scheduler: a run that starts there hands
them work they did not ask for (`shared-conventions.md` § Work you hand off). The code, the session and the
credentials stay on that workstation; Castalie receives the verdict and the cost.

## What the launcher owes

1. **A periodic trigger and a fixed number of slots.** For example every 5 minutes, with two slots,
   each guarded by a lock of its own. No free slot: exit. One run per invocation, then exit.
2. **Pick.** `scheduled_task_run_pick_next(picked_by=<host name>, lease_minutes=<maximum duration +
   15>)`. The host name is the one `workstation_list` shows for this machine — what `hostname` prints,
   which `cs agent-tasks` reports; on Windows, `$env:COMPUTERNAME` is accepted too — because Castalie
   compares it, ignoring case, with the workstation a task names: a run of a named task goes only to
   the launcher whose `picked_by` is that workstation, and every other launcher passes it by. A
   launcher on a station kept for its own work passes `only_targeted=true` and takes only the runs of
   the tasks that name it. The task is known only once the run is picked, so a launcher passes the
   longest maximum duration it plays, plus 15 (at most 495). `picked=false`: release the slot, exit.
3. **No screen.** A scheduled run's prompt goes to the session as it is. A launcher that already calls
   `cs prompt gate scheduled-run <run_id>` keeps working: the gate reads the run and lets it
   through (exit 1 only when the run cannot be read — close it as the fallback below does).
4. **One working copy per slot**, reset to the default branch before each run, never the main
   checkout another automation or a person is using. A run that opens a pull request opens it from
   there.
5. **The session.** Unattended environment (`CS_UNATTENDED=1`, and `CS_ROBOT_USER_ID` when the
   workspace has a robot account, `on-whose-behalf.md`); the task's `recommended_model` and
   `recommended_effort`, the launcher's defaults otherwise; `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
   `CLAUDE_CODE_USE_BEDROCK` and `CLAUDE_CODE_USE_VERTEX` removed from its environment (`cs prompt
   gate` does it for the command it starts), so the run is played on the workstation's Claude Code
   subscription and not billed per call (`shared-conventions.md` § Work you hand off); headless with machine-readable output (for
   Claude Code, `claude --print --output-format json "/cs:scheduled-run <run_id>"`), empty input,
   the permission policy the workstation grants its unattended sessions. Cut the session at
   `max_duration_minutes`, killing its whole process tree.
6. **The cost, always, after the session.** `scheduled_task_run_record_usage(run_id, total_cost_usd,
   model_used)`, read from the session's output; 0 and the requested model when the output is
   missing. Once per run, closed or not. The session never writes it.
7. **The fallback close.** When the session ends without a verdict — cut, crashed, or simply exited —
   `scheduled_task_run_complete(id, outcome="skipped", final_status="human_required", notes_md=<"the
   session ended without a verdict": exit code, duration, last lines of output>)`. An
   `already_completed` answer means the session closed the run itself: the normal case.
8. **A log line per run** on the workstation: slot, run, task, start, end, exit code, cost.
9. **Its own health, reported.** The launcher is itself a scheduled task of the workstation's
   scheduler: install `cs agent-tasks` on that machine (`--always-on` on a robot) so Castalie shows
   whether it runs, fails or is stuck, beside the tasks it plays —
   `${CLAUDE_PLUGIN_ROOT}/instructions/agent-tasks.md`.

## How to name and describe the task

The list and the task's page are read by people who never saw the prompt. They must understand the
task from its title and its description alone.

- **The title says what the task does, as an action, in a few words.** « Vérifier et relancer les
  traitements de la nuit », not « Vérification de la nuit » nor « Application des décisions de
  modèles ». Short, but explicit: a reader who does not know the project knows what it changes.
- **The description reads alone.** When it runs, what it looks at, what it does by itself, what it
  leaves to a person and where, and what it produces. No reference to a spec, a ticket, an internal
  code or a skill name: those belong in the prompt, for the agent.
- **Write it for the person who owns the workspace**, in the workspace's language, in short
  sentences.

## How to write the prompt

The prompt is short; the procedure lives in your repository, where it is reviewed and versioned.

- **Start with a versioned skill** of the repository (`/team:night-check`): what to read, what to
  repair, how to judge. The prompt says what this task asks of it.
- **Its constraints**: the window it covers, its budget, what it must never do alone.
- **Who decides**: the task's « Responsable » (`owner_user_id` on `scheduled_task_create` and
  `scheduled_task_update`, the picker on the screen) — its runs' decisions and tickets go to that
  person. A prompt may name someone else for one kind of question. Without either, the owner of the
  subject is asked — its domain's, then its objective's — never the task's last editor.
- **Where to tell them**: the brief or spec whose thread receives the mention, by id. Without one,
  the decision waits in the queue and nobody is mentioned.

```
/team:night-check
Window: yesterday 09:00 to today 09:00, Paris time.
Decisions: Jane Doe (jane@example.com), on brief 42.
Retry only what the retry list allows. A ticket only on recurrence, after a duplicate search.
Close the run with a verdict in figures.
```

A run that needs to come back later — a job to finish, a release to land — closes with
`follow_up_not_before` and `follow_up_md`: Castalie creates the follow-up run in the same gesture,
and the session that plays it does only what `follow_up_md` says.

## A ready-made task: the strategy scout, every weekday morning

The kit's `strategy-scout` skill keeps the strategy tidy: it applies what one revert takes back,
reports it, and files a question only when the choice is the leader's — one a day at most. A workspace owner schedules it once:

| Field | Value |
|---|---|
| title | « Keep the strategy tidy each morning », in the workspace's language |
| cron | `0 7 * * 1-5` (07:00 on weekdays, in the task's time zone) |
| maximum duration | 30 minutes |
| prompt | `/cs:strategy-scout`, then `Leads to: <the leader's address>.` |

The launcher plays it like any other run, through `/cs:scheduled-run <run_id>`. Its report is the
run's notes; a question, when there is one, lands in the leader's decisions inbox, and the run
closes `passed`.

## The weekly review pass every workspace can install

Two kit skills, played one after the other in one weekly run:

- `review-rules` — acts on Castalie's ranking of the review panel's rules: at most three pull requests
  a pass, each turning an undisputed rule into a write hook or an analyzer rule with its test, or
  removing a rule the team keeps declining. Those pull requests are proposed, never merged by the
  skill. Then it fixes, in one grouped pull request shipped through the host's path, the
  pre-existing findings the panel saw outside a diff, and closes the rest with a reason.
- `retro-review` — the 100 oldest pending retrospective suggestions: each claim verified against the
  code, the ones that hold written where they belong in one pull request, every one closed with a
  reason. It reports the count still pending.

| Field | Value |
|---|---|
| title | `Weekly review pass` |
| cron | `0 6 * * 1` (Monday 06:00), time zone `Europe/Paris` |
| model, effort | `claude-opus-5-5`, `medium` |
| maximum duration | 90 minutes |
| prompt | `/cs:review-rules`, then `/cs:retro-review`; more than 100 suggestions left → a follow-up run the next day at 06:00 that runs `/cs:retro-review` alone |

Cost: about 8 to 10 $ per pass at API price, about 40 $ a month, more on a week that drains a retro
backlog. A workspace owner installs it — or brings an existing one up to date, never a second — with
`/cs:review-rules --install`.

## The monthly reviewer bench every workspace can install

`review-bench --monthly`: files the new regressions (recorded with `bug_record_regression`, or named
by a revert) and sound pull requests as cases, then replays every review lens on about 100 of them,
half regressions and half sound. Each lens's pass becomes the reference a modification of that lens
is compared with, in its own pull request (`cs review-bench check`, 30 cases, that lens alone).

| Field | Value |
|---|---|
| title | `Monthly reviewer bench` |
| cron | `0 5 1 * *` (the 1st, 05:00), time zone `Europe/Paris` |
| model, effort | `claude-opus-5-5`, `low` (each replay carries its lens's own) |
| maximum duration | 180 minutes |
| prompt | `Run /cs:review-bench --monthly in <owner/name>.` |

Cost: about 140 $ a pass for four lenses at API price, and about 10 $ per lens modification in the
pull requests, under the workspace's monthly ceiling, which Castalie enforces (`budget_exhausted`).
A workspace owner installs it with `/cs:review-bench --install`.

## The weekly SQL cleaning every workspace can install

`sql-cleaning`: the table-removal scripts declared in the SQL inventory (`target=tools`,
`kind=schema`) whose tables nothing reads any more, whose commit is fifteen days old and served on
every production address, proved on a throwaway database, then played on every database through the
channel the host declares — or handed to a person as a ticket when it declares none.

| Field | Value |
|---|---|
| title | `Weekly SQL cleaning` |
| cron | `0 7 * * 2` (Tuesday 07:00), time zone `Europe/Paris` |
| model, effort | `claude-opus-5-5`, `low` |
| maximum duration | 45 minutes |
| workstation | the one the host's binding says holds the channel |
| prompt | `Run /cs:sql-cleaning in <owner/name>.` |

Cost: about 0.5 to 2 $ a pass at API price; most weeks find nothing. A workspace owner installs it
with `/cs:sql-cleaning --install`.

## The monthly delivery latency every workspace can install

`delivery-latency`: last month's latency from queue to production and each test stage's duration,
against their targets (10 minutes median, under 2 minutes of tests in the gate and in the
pre-release barrier); when one is missed, one measured pull request that moves never-red and slow
tests to the night, fixes or sets aside flaky ones with a ticket, and targets the gate on the diff —
never a test deleted without its named duplicate.

| Field | Value |
|---|---|
| title | `Keep delivery under 10 minutes` |
| cron | `0 6 3 * *` (the 3rd, 06:00), time zone the workspace's |
| model, effort | `claude-opus-5-5`, `medium` |
| maximum duration | 90 minutes |
| workstation | the one that holds the delivery chain, when a workstation runs it |
| prompt | `Run /cs:delivery-latency in <owner/name>.` |

Cost: about 2 to 8 $ a pass at API price. A member proposes it with `/cs:delivery-latency --install`,
which creates it only on the person's formal answer.

## The monthly instruction bench every workspace can install

`instruction-bench --monthly`: files the month's session moments as situations (a moment of a real
session where the agent had to decide, paraphrased, with the decision the person showed was right),
then replays each section of the instruction file with and without it, one call each with no tool,
and has a judge say which answer came closer. Castalie classifies each section: to correct, without
effect, mixed, to keep, unmeasured. It runs on a workstation where the team's sessions run: the seed
reads that machine's transcripts.

| Field | Value |
|---|---|
| title | `Monthly instruction bench` |
| cron | `0 5 2 * *` (the 2nd, 05:00), time zone `Europe/Paris` |
| model, effort | `claude-opus-5-5`, `low` (each trial carries the bench's own model) |
| maximum duration | 180 minutes |
| prompt | `Run /cs:instruction-bench --monthly in <owner/name>.` |

Cost, measured on Castalie's own file on 17 October 2026: 8.62 $ a pass for 22 sections and 45
situations at API price, about 0.27 $ a section; under the workspace's monthly ceiling, which Castalie
enforces (`budget_exhausted`). A workspace owner installs it with `/cs:instruction-bench --install`.
