# Handing back: the four verdicts in full

The detail behind « The four verdicts » of `shared-conventions.md`, whose core every session already
holds. Read it when a turn ends on *I need you* or *For you to do*, when a decision is filed, when a
spending question comes up, and before a tab that filed decisions ends its work.

## The four verdicts, as they print

The two rules of `shared-conventions.md` stay in English; the verdict is written in the user's language. In French:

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
  sequel adds nothing the mission asked for; otherwise the session watches it as the first of
  those two rules says, and the turn ends on *In progress*; what needs a person's choice is a filed decision, and the turn ends on *I need you*; what needs a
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

## What the hand-back is not

- Not a progress log: a turn that did one thing says one thing.
- Not a place for evidence: a command, a query or a diff belongs where the skill already puts it.
- Not a replacement for the delivery report: where one is printed, the verdict follows it.
