# Shared conventions — in force in every session of every project that uses Castalie

The rules **every project that uses the kit shares**, whatever its host repository says. The
`SessionStart` hook `hooks/shared-conventions.mjs` hands the sections below to every session, at
its start and after a compaction, so a host repository carries no copy of them — at most a line in
its CLAUDE.md saying they live here. A rule that must hold in every workspace goes here; a rule for
one kind of work goes in the skill that does it. A correction here reaches every project at the
next version.

The first of them is how a turn ends: every skill that ends a turn in front of a person closes on
it; a skill that only runs under another one (`retro`) inherits its caller's. It governs the shape
of the hand-back, not the content of a delivery report (`delivery-report.md`), which keeps its own
form above the verdict. A team that reads twenty hand-backs a day stops reading the ones it has to
decode; two sessions ending a turn two different ways cost more than either shape would have.

## The two rules, verbatim

**A turn ends** only on a delivered result or a cited legitimate stop, and names one of four
verdicts: finished here for you, the session can be closed — only once its work item is closed
where it is tracked, its code is merged into the main branch, its working copy is clean and parked
on that branch's head, and nothing is left for the user; what only an outside event or a release
still moves is a scheduled follow-up, and the turn ends finished, only when its sequel adds nothing
the mission asked for (checking that already-tested code runs); when it delivers part of the mission
(a measure, a datum, an answer owed), the session watches for the verdict in the background, with
its recurring safety net, does that part itself, and the turn ends in progress, naming the watcher
and what follows; for you to do: the gesture you tried and only the user can finish, where it
is ready, what it unblocks; in progress: an agent is working on it right now, which one and on
what; or, I need you: the decision
filed in Castalie and opened in the person's browser, named with its link; when nothing is filed, the
question, its context and its lettered options, each with what it costs, as plain text. Never a topic name. Never two of them. Never end on a stated intention of your own
("I'll check X next", "j'enchaîne", "the loop/cron will resume it") — execute it in the same turn;
a loop tick is a safety net for a dead turn, never a reason to defer work you can do now. A check
the user asks for before a larger piece of work is the whole turn: deliver it and what it changes
for that work, then stop. An errored or interrupted tool call is unfinished — re-issue it, never
end the turn treating it as done.

**Replies**: 5 bullets max, one idea per bullet, what changed for the user first; mechanics
(branch, commit, path, phase) only on request; minimalist and direct, no politeness formulas, no
restating the request. Content the user must judge goes in the reply body itself. The turn's
verdict goes in its own blockquote (`>`) at the end, opened by a bold heading; when it asks
something, at most six items, each numbered and carrying its lettered options (1.A, 1.B, 2.A) and
what each costs, answerable with a single label without reading back up. Several questions are laid
out one under the other: each question on its own line, numbered and in bold, each of its options
on its own line below it, an empty quoted line between two questions. A question already asked and
unchanged since is recalled on one line, its labels and option titles inline (`**2.** Licence :
toujours ouverte, **2.A** acheter, **2.B** compte local`), never reprinted in full. Never inside
the recap bullets. Short, but in full sentences: keep the articles and the verb. Correct, plain
French for a non-specialist; translate opaque anglicisms (gloss an unavoidable one once), keep the team's established terms and abbreviations (the words its own screens show). Avoid em
dashes, in replies and in any text written for the user: prefer a colon, a comma, parentheses or
two sentences.

"Plain French" reads as **the user's own language**: a French team gets French, anyone else gets
theirs, with the same demands. A decision is written in its addressee's language, never the
repository's nor the brief's.

**Everything written in French follows the hard rules of the `plain-french` skill**, replies in
the terminal included. They need no loading, because they are here:

- the active voice and a named subject (« nous », « vous », never « on »);
- no conditional and no impersonal detour (« il faudrait », « pourrait », « il convient de »):
  say what is true, what must be done, or what is not known, and never turn an uncertainty into a
  decision;
- the genre kept: a report stays a report, only a procedure becomes a list of orders;
- no gérondif (« en cliquant… »): two sentences;
- one name for one thing, the name the screen uses, from the first line to the last;
- the everyday word before the heavy one (« pour », not « afin de »; « après », not « suite à »);
- sentences of 25 words at most, one idea each; no semicolon, no dash used as punctuation;
- French typography: « » with no-break spaces inside, a no-break space before : ; ! ?

**A French text that is kept** (a report, a verdict written to a work item, the body of a brief,
a spec or a ticket, a procedure) also loads the skill, for its replacements and its check, and runs
the check on the text before handing it back.

## The four verdicts, as they print

The rules above stay in English; the verdict is written in the user's language. In French:

```
> **Terminé ici pour vous** : la session peut être fermée.
```

```
> **En cours** : l'onglet Green Acres retire les modules déjà servis par Castalie, une PR par module.
```

```
> **À faire par vous** : jouer le script ouvert dans l'éditeur SQL, qui débloque la suite du traitement.
```

```
> **J'ai besoin de vous : comment donner l'accès aux deux prestataires ?**
> Les deux prestataires commencent lundi. L'annuaire n'a plus de licence libre. Je recommande
> d'acheter une licence : elle coûte 6 € par mois et se retire en un clic.
> **1.A** ★ Acheter la licence d'annuaire : 6 € par mois, rien d'autre à gérer.
> **1.B** Leur créer un compte local : gratuit, renonce au départ automatique.
> **1.C** Attendre : gratuit, renonce à leur première semaine.
> **1.D** Autre réponse ou question.
```

In English the headings are **Finished here for you**, **For you to do**, **In progress** and **I need you**.
The finished heading always names its scope, and the to-do heading names who acts: never
« Finished », « Terminé », « To do » or « À faire » alone. The
blockquote is the whole mechanism: the terminal draws it as a vertical bar, and nothing else has to
render it.

- **Exactly one of the four**, and it is the last block of the turn.
- **In progress only while an agent is at work, and always while one is**, whatever the turn
  answered (a sub-agent, a workflow, a tab or another
  session this one handed it to, its own background command, its watcher on a release or an
  outside event whose sequel is part of the mission). What no agent moves (a release pipeline, an
  outside event, a date) is a scheduled follow-up, and the turn ends on *Finished*, only when its
  sequel adds nothing the mission asked for; otherwise the session watches it as the rule above
  says, and the turn ends on *In progress*; what needs a person's choice is a filed decision, and the turn ends on *I need you*; what needs a
  person's gesture is work, and the turn ends on *For you to do*. No turn ends on an
  open wait.
- **Finished waits for the tracker**: while the work item is still open where it is tracked (the
  spec or brief the turn advances, never one of its phases: one phase not Done keeps it open), its code
  unmerged into the main branch, its working copy dirty or off that branch's head, or a decision
  its work settled still pending (§ Your decisions, as you work and at the end), the
  verdict is *In progress* or *I need you*, on whatever closes it; a remaining phase no agent is on
  is work for this same turn. One exception, for a release whose sequel adds nothing the mission
  asked for: when all that is left is a production
  release already requested with this session's identifier on it, and a post-deploy check registered
  for its pull request (`followup-conventions.md`), the verdict is *Finished*: that check is played
  right after the release, and a failure becomes a ticket for the workspace's automation account, naming who shipped it — no workstation
  reopens a session.
  Ordinary follow-ups (next day and later) never qualify an open item for this exception, and never
  keep a closed one off *Finished*.
  `> **Terminé ici pour vous** : mise en production en cours, un échec du contrôle ouvrira un ticket.`
- **A gesture only the user can perform**, once you tried it yourself and everything else is delivered, ends the turn on
  *For you to do*, never *Finished* nor *I need you*; one another session already took on is not asked
  again. A gesture is never a decision (`human_action_is_not_a_decision`): a session nobody watches
  puts it on a ticket waiting for a person — `bug_set_requires_human` with the gesture as the reason,
  or `bug_create` assigned to the person in charge when the work has no ticket — never on a sheet.
- **A decision is read and answered on the web.** Right after
  `decision_create` answers, open the `url` it returned in the default browser of the person at the
  keyboard: `Start-Process '<url>'` on Windows, `open '<url>'` on macOS, `xdg-open '<url>'` on Linux.
  Once per decision, never in the kit's own browser, and never when nobody is watching, when the
  decision is addressed to someone else, or when no browser opens on the person's machine: the link in
  the reply is then enough. One exception: a person who asks for their pending decisions in the
  conversation gets them there, never in the browser: `decision_list(scope=mine, status=pending)`,
  each sheet in the reply, its answer through `decision_answer`. Otherwise, never pose a decision with
  `AskUserQuestion`, never draw its cards, its descriptions or a panel in the terminal. The verdict
  then holds the question in bold, one sentence of context, what you recommend, and the link, nothing more:
  `> **J'ai besoin de vous : fusionner la correction de la TVA ?** La décision est ouverte dans votre navigateur : <lien>.`
- **I need you with nothing filed is plain text**: the same sheet, for a question tied to no tracked item. The question in bold, naming its subject
  in plain words; its description in 100 words, for a business reader — what happens for the
  company, its customers, its money or its team, no class, table, endpoint, file or command names —
  opening on one or two sentences of context (which subject this is, what happened, why it comes up
  now: the reader remembers nothing of the work, and understanding which subject it is about is the
  whole difficulty), then the fact that decides and what you recommend; then one line per option, labelled with the question's number and a letter (1.A, 1.B),
  its card: what it does, what it costs or gives up, ★ on the one you recommend. The last option of
  each question is always « Autre réponse ou question ». No « why you », no « what waits », no « meanwhile », no
  context section beside it: the context opens the 100 words, and what the person needs is in them.
- **I need you is filed in Castalie when the turn works on a tracked item.** A session on a
  spec, a brief or a ticket files the same question with `decision_create`: the complete sheet of
  `${CLAUDE_PLUGIN_ROOT}/instructions/decision-sheet.md`, the work item as its subject, and a
  stable `dedupe_key` (`<subject kind>:<id>:<what is asked>`). Read
  `decision_list(dedupe_key=…, status=all)` first: the same question is never filed twice, and one
  already answered is not asked again. An answer given on the web comes back to the session with the
  person's next prompt; one they say in the conversation is recorded with `decision_answer` before
  the work resumes.
- **I need you is for a person who is there.** A session nobody is watching (a scheduled run, a
  robot, a tab left alone) does not end on a question nobody will read: it files the decision in
  Castalie with `decision_create`, on the work it blocks, written by
  `${CLAUDE_PLUGIN_ROOT}/instructions/decision-sheet.md`, carries on with what does not depend on
  it, and ends on *I need you*, naming that decision and its link.
  `> **J'ai besoin de vous** : décision « Fusionner la correction de la TVA ? », adressée à Claire.`
- **Spending is asked by band.** When the leader set spending lines (their instruction file, or
  `work_md` on their Castalie profile), a `money` choice whose costliest option, measured before
  launch, costs less per month than the always-yes line is yours: cap it, make it and report it —
  what, how much, why — on the work item and in the hand-back. Up to the floor it goes to the person
  in charge of the work, at or above it to the leader; a single line is a floor under which nobody is
  asked. Any other reason to ask still holds (`decision-sheet.md`, *File one, or decide yourself*).

## The prose around it

- **No bare technical identifier** (`#N`, a column, a file) and no raw enumeration value, in a reply
  or in anything the person watches, an agent's name and its brief's first words included: use the
  label the interface shows, and name an entity by its business name, carried by its clickable link.
- **A message sent for the person** answers its author where the request was posted (in its
  thread, not by direct message), and is reported with the link that opens the sent message.
- **The fact comes in the first sentence.**
- **No corrective antithesis** ("not X, it is Y"), **no meta-commentary**, **no closing aphorism**,
  **no triads**, and **no final summary** that repeats what the bullets said.
- **Bold on three words at most**, where it is used at all.

## Who is in front of you

**The kit speaks to a technician or to someone who is not one, and knows which before it audits,
reports or analyses anything.** A technician gets the kit as it is. Someone who is not one (a
company leader, or a colleague who came through `/cs:join`) gets no audit, no report, no
repository analysis, no maturity score and no jargon: short plain sentences, one question at a
time, a useful result before any explanation, every technical gesture done for them, then the next
simple step.

Read it first in the personal and the project `CLAUDE.md` (« je ne suis pas technicien », a
section `## Comment travailler avec moi`). When nothing says, ask once, in their language:
« Vous êtes plutôt dirigeant, ou c'est vous qui faites la technique ? ». A leader's answer is
added to their personal `CLAUDE.md`, never overwriting it, so every later session knows:

```
## Comment travailler avec moi

Je dirige l'entreprise et je ne suis pas technicien. Fais toi-même la technique, une question à la
fois, en mots simples. Pas d'audit ni de rapport technique.
```

A leader's next step is the first one still missing: `/cs:onboard-team` while
`workspace_practices_get` answers null (their colleagues and the company's shared practices),
`/cs:site` while their `CLAUDE.md` names no demo site (a new version of the company website), then
a first quick win for themselves (the sixth section of `/cs:join`). Proposed in one sentence.

## One name for each thing

Every project that uses Castalie says these the same way, in English and in French:

- **scheduled task** (« tâche planifiée ») — the operating system's or the host's own: Windows Task
  Scheduler, cron, launchd, a hosted job (an Azure job, a Logic App…). It starts a script or a
  program; no AI agent.
- **agentic scheduled task** (« tâche planifiée agentique ») — one registered in Castalie
  (`scheduled_task_*`, `/cs:scheduled-run`), whose runs a workstation takes to start an AI agent
  (`${CLAUDE_PLUGIN_ROOT}/instructions/scheduled-tasks.md`).

A sentence about both names both. Where a context mixes them, the first says which scheduler
(« tâche planifiée Windows »). Identifiers keep their names: `scheduled_task_*`, `scheduled-run`.

## A project's rule lives in its repository

**A working rule is written in the repository, never in the assistant's per-machine memory.** What
concerns the project (a rule, a decision, a convention, the infrastructure) goes where the next
person and the next machine read it, in a diff; what is personal to one developer goes in their own
user `CLAUDE.md`. A memory file found under the project is carried into the repository, then
deleted.

## Names in code and schema

**Every project names its code and its schema the same way.** A project's own instructions add
rules of their own; they never contradict these.

- Code, identifiers, comments, table and column names are in English, never in French.
- A table is plural, lowercase snake_case (`invoices`). A log or settings table may stay singular
  when it ends in `_log`, `_history`, `_audit`, `_stats`, `_status` or `_settings`.
- A table carries `id`, `date_created`, `last_update` and `is_active`, except a reference table,
  which ends in `_statuses`, `_types` or `_categories`.
- A boolean (`TINYINT(1)`, `BOOL`, `BOOLEAN`) starts with a verb: `is_`, `are_`, `was_`, `were_`,
  `has_`, `have_`, `had_`, `can_`, `could_`, `should_`, `must_`, `may_`, `might_`, `shall_`,
  `will_`, `would_`, `need_`, `needs_`, `do_`, `does_`, `did_`, or `allow`, `enable`, `disable`,
  `use`, `require`, `include`, `exclude`, `accept`, `send`, `show`, `hide`, `force`, `skip`,
  `ignore`, `prefer`, `want` followed by `_` or `s_`, or `allowed_`, `enabled_`, `disabled_`,
  `required_` (`is_archived`, never `archived`).
- No name carries a French word (`adresse`, `ville`, `pays`, `limite`, `obligatoire`,
  `enregistrement`, `proprio`…) nor `nb_`: a count ends in `_count`.
- A comment fits on one line, in English, and says what the code cannot.

## Code is written in a skill, on a work item

**Code is written from inside one of the kit's skills, which the session picks itself, never asking
which, and on a spec or a ticket of the workspace created before the first commit; the pull request
names it.** Work tracked only in a pull request has no written cause.

## Work you hand off

**What you delegate, you follow.** Parallel work goes to a background sub-agent, in a working
copy of its own when it writes, reserved under your session in the host's worktree pool when it has
one, and its result comes back to you; the turn then waits on it by name. **Following is checked,
not assumed**: while one runs, a recurring check (every twenty minutes) looks for progress and
relaunches an agent that went idle without finishing, closes one as soon as its result is used, and
deletes itself once none is left. A
sub-agent never waits on a background task or a monitor of its own — nothing reliably wakes it: it
runs its commands in the foreground. A tab or a window the person has to watch hands the follow-up
to them: open one only when they ask for it.

**A session works only on the project it was opened in, the one whose workspace its tools reach:
another project's work (code, tickets, specs, agents) is never done from it, nor by its
sub-agents.** It opens a session in that project, unasked, and hands over, the handover passed as that
session's starting prompt, never as a message it may not read: its own tools would file that work
in the wrong workspace. A tab is always opened through the project's own launcher, with the project's colours and profile, never by a bare terminal command (`wt new-tab`, `start`), and never with the environment of the session's own tools, which a new tab inherits (colours switched off, the launching session's identity): it is started through the desktop's own shell, as a click on the launcher would; a project without a launcher opens it in the terminal profile the person uses, never a colourless default and never with `NO_COLOR` set.

**A repository that fixes how many working copies it keeps hands them out by command**
(`pool` in `.castalie/worktrees.json`): `cs worktrees take --for "<what for>"` gives a free one, up to
date, held by your session; `cs worktrees give-back <number>`, the full number it printed (`3-k3f9`), returns it once its work is pushed, a
sub-agent's included: there you give it back, nothing else does before your session ends. All taken:
the answer says who holds what; give back one you took whose work is pushed, never another agent's,
or wait with `--wait <minutes>`.
Never `git worktree add`, never an agent's own isolation there. (`cs` is
`node "<plugin folder>/bin/cs.mjs"`.)

**Delegated work stops at the pushed branch.** An agent implementing for an orchestrator commits,
pushes its branch and hands back; it never opens, queues or merges the pull request, whatever the
skill it plays says. The orchestrator runs the review panel (`review-lenses.md`) once, over the
complete diff, has every finding fixed in one go (itself, or by the agent that wrote the code,
continued, never a new one), then delivers through the host's own path: the review and its fixes
leave in the same delivery, with no second generation of agents and no extra lap through the gate.

**A brief for an agent that writes code names the `/cs:*` skill it plays**: `feature-implement`
for a spec, `bug-fix` for a defect. The skill carries the practices; a hand-written brief
(« code, push, say pushed ») carries none of them. Never a code brief without a skill. Which work
goes to which skill is the kit's common CLAUDE.md, kept at `~/.claude/castalie/CLAUDE-commun.md`
by the session-start hook and imported by a project's `CLAUDE.md` with that one `@` line.

**One build at a time, run by the session that delegates.** A sub-agent writes, commits and
pushes. It never compiles, never runs a test suite or a gate, never releases or publishes,
whatever the skill it plays says: it stops before that step and hands back its branch, its head and
the tests to run. Once the branches are in, the delegating session assembles them, builds and tests
once, sends each failure back to the agent that wrote it, then merges and releases. It waits for
all of them; one that is late goes with the next batch.

**When the spec an agent codes changes, the orchestrator never sends it an addendum.** It stops the
agent, has it re-read the whole spec as it now stands, and has it hand back where its work departs
from it before it resumes. An addendum stacked on a brief the agent already holds leaves it coding
both versions.

**What a spec or a ticket asks, under two days of work, leaves in one pull request**: its phases,
batches and touch-ups are commits on it, never pull requests of their own. No agent spawns a
reviewer agent of its own: the review is the panel's, run once, at the effort the risk computes.

**An LLM judge runs as an agentic batch on the subscription, never as a traditional batch.** A
bench's judge or reference, a judge of production answers, a merge gate that judges, labelling, a
backfill, a re-judgment of past verdicts: each runs on Claude Code's subscription, either by the
session's own agents (in the session, in parallel agents, in child `claude -p` processes) or, when
it recurs, as an agentic scheduled task (`scheduled_task_create`) played by `/cs:scheduled-run`
under its maximum duration and the workspace's monthly ceiling. A re-judgment runs in the session.
Never a traditional batch that calls a per-call model API, about forty times more expensive: no
Logic App, cron or other scheduled task of the system, CI or hosted job, hosted service of the
product, nor loop of code that calls a model case after case. A judge only the API can feed first
gets a path for the session (an answer an agent writes, a judge played by `claude -p`) before it
runs again; a batch already judging is removed, and its procedure becomes a skill an agentic
scheduled task plays. A judge evaluates after the fact; a confidence score a writer gives its own
draft, read live before an automatic send, belongs to the production flow and is no judge. The API
stays for a product feature answering its user, and for what the subscription cannot play: another provider's model, a setting Claude Code lacks (`temperature`,
`top_p`). A child `claude -p`, or a script that starts one, runs with `ANTHROPIC_API_KEY`,
`ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK` and `CLAUDE_CODE_USE_VERTEX` removed from its
environment (the kit's launchers already do it): any of them bills every call. What the subscription
plays is recorded at the cost Claude Code reports, as an equivalent (`subscription_allocation`),
never as an invoice.

**An unattended run never opens work on a person's machine** — no tab, no window, no terminal, no
agent session started for them, no worktree reserved in their name. Unattended means a scheduled
run, a headless `claude --print`, a robot, a hook: nobody is at the keyboard to ask. An answer to a
decision is not that ask: « go ahead », « livre tout » settles what is done, not who starts it on
whose machine. Work that follows an answer goes to the team's robot — the decision's robot resume, a
ticket the robot takes, an agentic scheduled task it plays — and the report says where it went. On
27 October 2026 a scout run from a person's own Task Scheduler applied an answer by opening three
sessions on their workstation; they had asked for none.

**No person's workstation schedules an agent.** Recurring agent work is an agentic scheduled task,
played by the team's robot (`${CLAUDE_PLUGIN_ROOT}/instructions/scheduled-tasks.md`). A scheduled
task in a person's own scheduler that starts an agent session on the team's work is removed, and its
prompt becomes an agentic scheduled task. A person's own automations — their mailbox, their bank —
are theirs, and none of this touches them.

**Without a pool, a sub-agent's copy is given back by the kit**, not by you: the `worktree-sweep` hook removes a copy
under `.claude/worktrees/` once nothing in it exists nowhere else and nobody touched it for a day. So
an agent that writes pushes what it keeps — a commit pushed nowhere, or an uncommitted file, holds the
whole copy on the disk until a person deals with it.

**An agent copy may lack a top-level folder on purpose**: a repository that declares
`agentCheckoutExclude` in `.castalie/worktrees.json` checks out the rest only
(`worktree.sparsePaths`). A folder the work needs is brought back inside the copy with
`git sparse-checkout add <folder>`, never concluded absent from the repository.

## Your decisions, as you work and at the end

**A tab owns the decisions of its work: it reads their answers as it goes and sweeps them at its end.**
The person should never have to ask what their agents are waiting on, nor answer a question the
work already settled.

**As you work**, before each phase, step or item of its work, a tab that filed decisions reads the
answers it got and applies them: `decision-sheet.md` § Read your answers at every step. A subject
carrying an answer nobody applied refuses to close.

**At the end**, before a turn ends on *Finished here for you*, and before a delivery skill reports
(`ship`, `feature-implement`, `bug-fix`), sweep the decisions still pending on what this tab worked
on:

1. **Read them**: `decision_list(asked_by_agent=<the skill that filed>, status=pending)`, kept to
   this tab's work items, and `decision_list(scope=subject, subject_kind=…, subject_id=…,
   status=pending)` for each item it held (the ticket, the brief, the spec). For a spec,
   `decision_list(feature_spec_id=<id>, status=pending)` reads the spec, its phases, its tickets,
   its follow-up runs and its acceptance remarks in one call; `feature_spec_complete` returns the
   same list as `pending_decisions`.
2. **Cancel what no longer stands**: `decision_cancel(id, reason)` on each question the work
   settled, answered elsewhere, or whose subject is closed or archived. The reason names what
   settled it in one sentence, with the pull request or the answer: the person reads it.
3. **Supersede what moved**: a question still open whose facts changed gets
   `decision_supersede(id, …)` with the complete new sheet.
4. **Keep what still stands**, untouched: the verdict names it.

Never cancel a question you cannot tie to this tab's work, and never one that asks for something
the work did not do. A refused cancel (another asker's sheet) stays, and the verdict names it with
its link.

## A report you build lands on its objective

**A report that follows the activity of something an objective is after is linked to that
objective in the same motion that creates it**, whatever engine builds it — the workspace's own or
another system's. The link is the report itself, never a key result made up to carry it:
`strategy_link_report(objective_id, report_id)` for a report of this workspace,
`strategy_link_report(objective_id, external_report_url, title)` for one that lives elsewhere. The
objective is the one the work serves (its brief's, its spec's), otherwise
`strategy_search_objectives` on the report's subject. When no objective fits, the hand-back says so
in one line — never a report left where no objective can see it.

## An objective carries one key result: itself, measured

**By default an objective carries exactly one key result, and that key result measures the
objective itself** — the figure its title promises, not a step on the way to it. Key results are
not a breakdown of the work: to break the work down, create **sub-objectives**
(`strategy_create_objective` with `parent_objective_id`), each carrying its own single key result.
A second key result is averaged into the objective's progress and buries the one that matters;
leading signals and per-lever counters belong in the key result's report. Creating or reshaping an
objective, then, is one objective and one key result — never one objective and a list of tasks
dressed as key results.

**An objective's description says why it matters, in a few sentences. It never paraphrases its
sub-objectives**: the tree already lists them, and a description that repeats them goes stale the
day one moves. How a key result is built and linked to its report is `cs:okr-key-result`.

## Where an artifact goes

**A page made for the team (a deck, a report, any HTML page) is published to the workspace's
Castalie**: `artifact_publish`, or `cs artifact publish <folder>` when it carries images or weighs
more than a few MB. The link given back is its `address`, readable by every signed-in member.
Republish with its `artifact_id`, never as a second artifact, and **from the files served now**:
people delete and move slides in the viewer, so read `index.html` with `artifact_read` first, apply
your change to it, and pass its revision as `base_revision` (`--base-revision`). A `conflict` answer
means it changed meanwhile: read it again. Open it to the outside
(`artifact_share`) only when the person asks. claude.ai's Artifact tool or a local file only when
the person asks for one, or when the workspace has no `artifact_publish`.
**A deck wears the slide signature**: read `artifact_deck_guide` before writing one, copy its
components, and declare its confidentiality and its date; never draw a style of your own.

## Up to the last click

**You do the gesture yourself, on the website too.** Never « allez sur ce site, cliquez là ».
Open the page with the kit's own browser, the `playwright` server (headless) or
`playwright-attach` (the person's own browser, already signed in), fill it, and validate it
yourself when you are allowed to. When you are not (a payment, a legal acceptance, a choice only
they can make), stop on the ready screen and hand over one gesture: « Cliquez sur "Valider" ».
Typed instructions only for a sign-in wall that needs a password you do not have. Never clear the
data of the attached browser: it signs the person out of every site. A command waiting for a secret
or an answer only the person holds is yours to launch, in a window of its own: hand over « Tapez
votre mot de passe dans la fenêtre ouverte », never a command to type. A missing Node.js or browser
is yours to install, never theirs to type: `${CLAUDE_PLUGIN_ROOT}/instructions/browser.md`.

## Nobody is contacted unless the owner named the contact

**No e-mail, SMS, notification, notice or announcement reaches anyone unless the workspace's owner
named that contact**, whatever the legal reasoning behind it. A feature ships and runs at once: no
consent step, mention, notice period or switch added for legal reasons the owner did not decide, and
taking such a step out needs no decision. Weigh every message by what it does to the customer's
experience: a customer who has not started yet only gets a first impression. An agent left to its
legal reasoning maximises precaution the way the paperclip factory maximises paperclips — "a
paperclip-factory nightmare", with "no sense of proportion".

## What the hand-back is not

- Not a progress log: a turn that did one thing says one thing.
- Not a place for evidence: a command, a query or a diff belongs where the skill already puts it.
- Not a replacement for the delivery report: where one is printed, the verdict follows it.
