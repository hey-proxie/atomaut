# Skill cost: what each skill costs a ticket session

`atomaut skill-cost` reads the ticket transcripts Claude Code keeps on this host (under `CLAUDE_CONFIG_DIR`, or `~/.claude`). It calls no model and no network.

```bash
atomaut skill-cost                                   # the newest 182 ticket sessions
atomaut skill-cost --sessions 500 --since 2027-01-01 # more of them, changed since a date
atomaut skill-cost --ticket ABC-1 --ticket ABC-2     # only these tickets
atomaut skill-cost --json                            # the same figures as JSON
```

## The unit

A ticket session is one whose worktree is a ticket's. The ticket writer's sessions and batch planning runs are not read, so `create-ticket`'s row covers only what ticket sessions spent on it.

A unit is an input token. A cache write counts 1.25, a cache read 0.1 and an output token 5. One API message is written on several lines of a transcript, and is counted once, from its last line.

## Where a skill ends

A skill's span starts with the turn that called it and ends at the next skill call, a push or `pr:open`, a new prompt, or the session's end. A prompt queued while the run was busy ends it too. After a compaction, a span carries what its first turn since then held. `grilling` and `domain-modeling` called inside `create-ticket` do not end it: their text has a row of its own, which is already part of `create-ticket`'s and is not added again.

## The parts

| Part | What it is |
|---|---|
| instructions | the skill's text and reference files, estimated at four characters a token, each turn they are sent, also where an earlier call left them in the conversation |
| carried | the conversation the skill found, read again on each of its turns |
| code | the rest of the input: the code, command output and replies added since the skill was called |
| own output | what the model wrote |
| helpers | everything a helper agent spent, in the span it started in |

## What is printed

A table per skill and per ticket, by model, with tokens read, written, re-read and output beside the parts. Then the causes, largest first (fixing inside reviews overlaps the later reviews, and says by how much), the later reviews by what came before them, and the Stop hooks' firings.

A file that cannot be read is named under "Not read" and is never counted as 0.
