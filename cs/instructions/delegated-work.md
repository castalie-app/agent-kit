# Work you hand off

The detail behind « Work you hand off » of `shared-conventions.md`, whose core every session already
holds. Read it before you start a sub-agent that writes, take a working copy, open a tab or a session,
run an LLM judge, or schedule an agent.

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
