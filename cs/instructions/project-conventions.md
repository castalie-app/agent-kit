# What every project does the same way

The detail behind the short lines of `shared-conventions.md`, whose core every session already holds.
Read the section a line points at when the work reaches it.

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

## A project's rule lives in its repository

**A working rule is written in the repository, never in the assistant's per-machine memory.** What
concerns the project (a rule, a decision, a convention, the infrastructure) goes where the next
person and the next machine read it, in a diff; what is personal to one developer goes in their own
user `CLAUDE.md`. A memory file found under the project is carried into the repository, then
deleted.

## Code is written in a skill, on a work item

**Code is written from inside one of the kit's skills, which the session picks itself, never asking
which, and on a spec or a ticket of the workspace created before the first commit; the pull request
names it.** Work tracked only in a pull request has no written cause.

## Nobody is contacted unless the owner named the contact

**No e-mail, SMS, notification, notice or announcement reaches anyone unless the workspace's owner
named that contact**, whatever the legal reasoning behind it. A feature ships and runs at once: no
consent step, mention, notice period or switch added for legal reasons the owner did not decide, and
taking such a step out needs no decision. Weigh every message by what it does to the customer's
experience: a customer who has not started yet only gets a first impression. An agent left to its
legal reasoning maximises precaution the way the paperclip factory maximises paperclips — "a
paperclip-factory nightmare", with "no sense of proportion".
