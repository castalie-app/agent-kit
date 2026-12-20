# Castalie: the instructions every project shares

Copied by the Castalie kit at each session start to `~/.claude/castalie/CLAUDE-commun.md`, the one
path a project's `CLAUDE.md` imports (`@~/.claude/castalie/CLAUDE-commun.md`). Edited in the kit
only: a copy changed by hand is overwritten at the next session start.

## Which work goes to which skill

| Work in front of you | Skill |
|---|---|
| A written spec to code | `/cs:feature-implement` |
| A defect, a regression, "it doesn't work", an error trace | `/cs:bug-fix` |
| One deliverable, an afternoon of work | `/cs:feature-single-deliverable` |
| A need with its own measure of success, not yet framed | `/cs:feature-brief`, then `/cs:feature-spec` |
| A branch ready to deliver | `/cs:ship` |

**All code goes through one of these skills, a delegated agent's included.** A brief for an agent
that writes code names the skill it plays (`feature-implement` or `bug-fix`); the agent stops at its
pushed branch, and the orchestrator runs `/cs:ship` once, over the complete diff. Never a brief that
says only « code, push, say pushed »: it skips every practice the skills carry, and the review
panel never runs.

**What a spec or a ticket asks, under two days of work, leaves in one pull request**, its phases
and touch-ups as commits. No agent spawns a reviewer of its own: the review is `/cs:ship`'s panel,
once, at the effort the risk computes.

The rest of the kit's shared conventions reaches every session through the kit's session-start hook.
