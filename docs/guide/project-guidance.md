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
