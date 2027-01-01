# Project guidance

A repository can say what its owners have decided and prefer, so that each planner, worker and reviewer does not guess it again. It is optional. A repository with no `.atomaut/` folder gets the same briefs as before, and deleting the folder opts out. There is no setting.

## The files

| Path | What it holds |
| --- | --- |
| `.atomaut/design-principles.md` | Tradeoffs, defaults and prohibited outcomes. |
| `.atomaut/project-goals.md` | What matters most, in measurable terms. |
| `.atomaut/empirical-research.md` | What has been measured, and what evidence a claim needs. |
| `.atomaut/decisions/*.md` | One settled question each. `README.md` there is not read as one. |

A decision is markdown with front matter:

```markdown
---
id: D-lists
title: Long lists are paged
status: accepted            # or superseded
question: Should a long list page or scroll?
scope:                      # leave out for the whole repository
  paths: [src/ui]
  labels: [frontend]
escalation: reserved        # optional, the escalation list id the question had
source: https://linear.app/acme/issue/ACME-12   # where it was settled
decided-by: owner           # the role that decided
date: 2026-12-31
review-by: 2027-06-30
supersedes: D-old-lists     # optional, one id or a list
---
## Decision

Page it.

## Rationale

A page keeps the first load fast.
```

A decision is put in a brief only when all of these hold:

- its status is `accepted`, and no accepted decision names it in `supersedes`;
- the ticket has one of its labels, when it names labels;
- `review-by` is today or later;
- every path of its scope exists;
- no other such decision answers the same question differently for some of the same work.

A decision that is stale, conflicting or unreadable is named in the brief with the reason, and in the board's log. A superseded decision stays superseded even when the one replacing it does not apply to a ticket, so give the newer one the scope of the older, or wider. `scope`, `escalation` and `supersedes` may be left out; every other key in the example must be there, or the file is not used. Any other key makes the file unreadable, so a misspelled one cannot widen a scope.

## Writing them by interview

```
atomaut guidance interview [--repo <path>]
```

It needs a terminal. It asks about tradeoffs, defaults, prohibited outcomes, measurable priorities, what has been measured and what evidence a claim needs. Each answer is one line, and an empty line goes on to the next question, so every question can be skipped. It writes only what was typed: a skipped question leaves no text, and a document with no answer is not created. An existing file is never replaced: the new answers are shown, and added to its end only after a yes (the default is No). A symbolic link is left alone, and when `.atomaut` itself is one nothing is written. Nothing is written before the last question and the last yes or no, so stopping with Ctrl-C writes nothing, and nothing is committed or pushed. It writes the three documents, not `decisions/`.

A new document looks like this:

```markdown
# Design principles

## Tradeoffs

- Care over speed

## Prohibited outcomes

- Data loss
```

When it sets a machine up for the first time, `atomaut onboard` offers the interview at a terminal for the repositories whose checkout has no `.atomaut/`, with No as the default. It says nothing of it on a machine that already has a host file, with no terminal, or with a profile, and neither does a run in which you stopped an earlier question.

## Checking them

```
atomaut guidance check [--repo <path>]
```

It reads the files of the checkout, so you can check before you commit; briefs read `origin`'s default branch. It lists each file with its size, then what a brief would not carry: a decision that is stale, conflicting or unreadable (whatever label it names), and the sections left out to stay within the limits.

```
.atomaut/decisions/lists.md  412 bytes
.atomaut/project-goals.md  7034 bytes
Not used: .atomaut/decisions/lists.md: it was to be reviewed by 2026-12-31
Left out of a brief, from .atomaut/project-goals.md: Long
A brief takes at most 6144 bytes of each document (the decisions count as one) and 12288 in all.
These are the checkout's files. Briefs read origin's default branch, as last fetched: commit and push a change for runs to see it.
```

It exits 0 when everything is used whole, 1 when something is not, and 2 when it cannot run.

## A question a decision has settled

Before a run that stopped on a question is parked for you, the board looks for an accepted decision that asks it. The two questions are compared by their words alone, with case, numbers and ticket keys removed: the words both have must be at least 0.8 of the words either has. No model is asked. Which repositories keep decisions is read once a minute while a run is running or parked, so a newly pushed first decision answers within that. The decision must also be in scope: the ticket has one of its labels, when it names labels, and the ticket or the question names one of its paths, when it names paths. A question the ticket's own Decisions already record with a person's answer is left to them.

- One decision in force matches: the run is sent it and carries on. The ticket's Decisions get an entry marked as automatic that names the file, and the card shows it. You overrule it as any automatic answer, through the answer route ([Answering a run](../answering-a-run.md)).
- A decision matches and cannot be relied on (stale, superseded, conflicting, or it settled an item only a person answers): the run parks, and its card names the files and why.
- Nothing matches: the run parks, or the answerer tries, as before.

A decision answers a question that names no item of the escalation list, or `reserved`, since you have then already decided it. `outward`, `access`, `discard`, `frozen`, `legal` and `contradicts` always reach a person. No setting is needed, and a repository with no decisions parks as before. The answerer (`tickets.autoAnswer`) is separate.

## Proposed decisions

When you answer a run through the answer route, and its repository has a `.atomaut/decisions/` folder on the default branch (a `README.md` in it is enough), the board keeps your answer as a proposal in its state directory, `guidance/proposals/`. No brief and no lookup reads it.

```
$ atomaut guidance proposals
D-NBF-1  (app)
  Question: Should a long list page or scroll?
  Answer: Page it.
  From: https://linear.app/x/NBF-1
atomaut guidance accept <id> or reject <id>. One not accepted is deleted after 30 days.

$ atomaut guidance accept D-NBF-1 --labels frontend
Wrote .atomaut/decisions/d-nbf-1.md in /home/me/app. Nothing is committed: read it, then commit and push it. Runs read it from origin's default branch.
```

`accept` writes into the clone the host file names, or the checkout `--repo` names, and replaces no file. The decision covers the whole repository unless `--paths` or `--labels` narrow it, and is reviewed 180 days after the answer unless `--review-by` says otherwise. Its `## Rationale` says where the answer was given: add your reasons before you commit it. `reject <id>` deletes the proposal.

- The same answer to a matching open proposal adds its source to it; a different answer replaces it.
- An answer that repeats an accepted decision is proposed as one more source for it. A different answer to its question is proposed as a decision that supersedes it.
- Nothing is proposed for an `access` or `legal` question, or when the question or answer matches the leak scan or looks like a secret or an email address. This check reads shapes, so read a proposal before you accept it.

## Where it is read from

`origin`'s default branch (`origin/HEAD`, else `origin/main`) in the host file's clone, as last fetched. A symbolic link there is not followed. A file only in a working tree or a pull request is not read, so a change cannot rewrite the guidance it is reviewed against. The board reads the repositories a run is planned for or works in. When none is known yet and the host has one clone, it reads that one.

## Limits

At most 6 KB of each document (the decisions together count as one) and 12 KB in all, taken in this order: decisions, principles, goals, research. A section, which is a heading and the text under it, is taken whole or not at all; when one does not fit, its subsections are left out with it. The brief names what was left out and the command that shows it. A file over 1 MB is not read.

## Precedence

Highest first: the escalation list, security and approval rules; the ticket's Decisions; the plan's decisions; accepted project decisions; design principles; project goals; empirical research; lessons from earlier runs. Guidance never grants a permission.

## What a brief carries

```
## Project guidance

The owners of this project wrote what follows, in `.atomaut/`. ...

### app

#### Design principles (`.atomaut/design-principles.md`)

> Keep it plain.
```

## Risks and rollback

A match by words can be wrong: a question worded almost as a settled one may ask something else. The ticket's entry and the card name the decision, and your answer overrules it. Rewrite the decision's `question`, narrow its scope, or mark it `superseded` so it does not happen again.

Guidance is text a model reads, so a vague or outdated line can steer a run wrongly. Give a decision a `review-by` date and keep documents short. To roll back, delete the files on the default branch: the next brief is as before.
