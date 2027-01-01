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

Guidance is text a model reads, so a vague or outdated line can steer a run wrongly. Give a decision a `review-by` date and keep documents short. To roll back, delete the files on the default branch: the next brief is as before.
