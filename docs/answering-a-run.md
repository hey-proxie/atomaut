# Answering a run that asked a person

A run that is stuck on a question only a person can settle ends `needs-human`, and its card is in **Needs you**. Which questions may reach a person at all is the planner's rule (A11-257): most are settled before a run starts. For the ones that do, there is one way to answer that the board records, and it is an API call. There is no Answer box on the card, and nothing reads what a person types in a terminal.

## The call

```bash
curl -sS -X POST \
  -H "x-ticket-token: $(cat ~/.local/state/atomaut/tickets/board.key)" \
  -H 'content-type: application/json' \
  -d '{"answer":"Keep the current wording.","who":"the chairman"}' \
  http://127.0.0.1:<port>/api/queue/<KEY>/answer
```

The key is the instance's own (`board-key.ts`), sent as `x-ticket-token`, as for every other write. The chairman session and the Telegram asks bot answer through this route, and through nothing else.

| Body field | |
| --- | --- |
| `answer` | The person's answer, as text. Required, at most 4,000 characters. |
| `who` | The name the entry is headed with. Optional, one line of at most 60 characters. When absent, it is the tracker's name for the key's person, else "a person". |

## What the board does, in this order

1. **It refuses, naming why, unless a run is waiting on a person.** The ticket's run must be on the board and finished with a `needs-human` outcome the board could read, the ticket must not be completed or closed in the tracker, and the tracker must be able to edit a ticket's text. A refusal is a `400` with `{ "error": "<why>" }`, and nothing is written or sent.
2. **It writes the ticket first.** It reads the ticket's description fresh and adds an entry to it, through the tracker plugin's `updateTicketText`:

   ```md
   ## Decisions (<who>, <YYYY-MM-DD>)

   * **Question:** <the run's needs-human reason, as the board shows it>
   * **Answer:** <the answer, as given>
   ```

   The entry goes in as the description's last section, or under the last section when that has the same heading. The same question and answer already in the description is not written again. A write the tracker refuses is a `400`, and the run is sent nothing.
3. **It sends the answer to the waiting run.** A run that is parked (its workspace still open) is sent one message: who answered what, where the ticket records it, and an instruction to carry on with the answer and to link that entry whenever it tells a pull request that a person decided something. The board then sees the agent working again and resumes the run, as it does for any parked run.

A worker, a planner or a reviewer never writes a Decisions entry: only this route does, the board's automatic answer (below) under its own heading, and `POST /api/queue/<KEY>/decision` (A11-467, what `atomaut mcp`'s `add_decision` calls), which appends a person's decision with no run waiting on one as a `**Decision:**` bullet under the same heading; each only from the text of the request. The two never write one ticket at once: while either holds it, the other is refused and says so. `atomaut mcp`'s `set_state` and `link` (A11-476) record their `Moved to <state>: <reason>` or `<KEY> blocks <OTHER>: <reason>` entry through the same lock, before they act, and act on nothing when it cannot be written. `ticket:hook` refuses every ticket run a command that names the key's file or a queue action route, and any file tool on the key.

## The answer

A `200` carries the queue, as the other verbs do, and:

| Field | |
| --- | --- |
| `written` | `true`: the entry is in the ticket. |
| `delivered` | `true` when the run was sent the answer. `false` when its workspace is gone, so nothing was waiting for it. |
| `why` | When `delivered` is `false`, why. The answer is in the ticket, and the run that works the ticket next reads its Decisions first. Retry plans or works the ticket again. |

A `502` means the answer **is in the ticket** and herdr would not take the message to the run (`agent_blocked`, for one): `{ "error": "...", "written": true, "delivered": false }`. Send the same answer again. It finds its entry already in the ticket, writes nothing a second time, and sends the message.

## What a live session is told of a decision (HEY-629)

A worker reads its ticket's Decisions once, before its plan. So when `POST /api/queue/<KEY>/decision` records one for a run that is live, the board types one line into that run's pane, as `pane_input` does and with its guards: a new Decision stands on the ticket, read the file it names before the next step. The file holds the lines that differ and the whole description. The same Decision is told once to a run.

A `200` carries `session`, and `add_decision` says it in words:

| `session.kind` | |
| --- | --- |
| `told` | The line was typed: the run was at work, or waited on a declared wait or on its own background work. A planner is told as a worker is. |
| `no-live-run` | `why`: the ticket has no run on the board, or its run is queued (it reads the Decisions when it starts) or finished. |
| `not-told` | `why`: the run is starting, its result is still being recorded, its pane shows a dialog or cannot be typed into (the board's pass tries again), a person is talking to it, it waits on a person (answer it, or use respond or retry), the board does not know which text it was given, or it has the Decision already. |

The decision is in the ticket in every case. A board that tells no session answers no `session`.

## When the tracker is slow (HEY-272)

The MCP server's `queue`, `add_decision`, `comment`, `set_state`, `link`, `unlink`, `file_ticket`, `move`, `close_pr`, `arm`, `disarm` and `config` ask the board to answer within 12 s. A write that has not finished by then, or that failed because the tracker did not answer, is answered `not yet: ...`, which is not an error. It names Linear only when a Linear call is under way or was the last to fail.

- `queue`, `add_decision`, `comment`, `set_state`, `link`, `unlink` and `file_ticket` without `repo` are saved in `accepted-writes.json`, beside the queue file, and tried again after 5 s, 30 s, 2 min and then every 5 min, for 24 h, over restarts too. A `file_ticket` waits at least 60 s before each new try. Writes on one ticket run in the order they were asked for.
- The others go on, but are not tried again and do not survive a restart.
- Calling the tool again with the same arguments starts nothing: it answers how the write stands, for up to an hour after it ended. A repeat is matched by its content, `confirm` left out.

A route that is refused ends the write, and the refusal is in the board's log and in the repeat's answer.

When a call gets no answer at all in 20 s, the tool asks the board for its health: a board that answers is running, and the tool says to read the ticket before sending again. `is atomaut ticket:serve running?` is said only when it does not.

## What reads the entry

Every brief tells a worker to read the ticket's `## Decisions` sections before the plan: a decision overrides the plan, its files and the worker's own preference. The planner's brief asks for a `## Ticket decisions` section in the plan, one `Follows:` or `Conflicts:` bullet for each decision, and the board does not attach a plan that has a `Conflicts:` bullet or no such section. The reviewer reads the ticket's decisions through `decisionsOf` (`ticket-decisions.ts`).

## A question a project decision has settled (HEY-638)

Before a run is parked, an accepted decision in the repository's `.atomaut/decisions/` that asks the same question answers it, with no model and no setting: see [Project guidance](guide/project-guidance.md). The entry is an automatic answer like the one below, and this call overrules it. A person's answer through this route is also kept as a proposed decision when the repository keeps decisions (`atomaut guidance proposals`); it is no policy until an owner accepts and commits it.

## A question answered automatically (A11-438)

With `tickets.autoAnswer` on in the host file (off by default), a cheap model tries a worker's question before the run is parked for a person. It takes only a `needs-human` that names no item of the escalation list. A talk session's, a batch's, an outcome the board could not read, and a question the run asks again after it was answered automatically always wait for a person.

**What is never answered** (HEY-52, `auto-answers/never.ts`), whatever the confidence. Any one of these parks the question:

1. The question names an item of the escalation list.
2. The question, or the answer to it, has a word about money or prices, publishing, releasing or announcing, deleting or discarding, signing in, tokens, credentials or access, licences, a pinned version, the fleet or its workers, or a screen reader stack. A false hit costs only a wait. "Version" alone is no hit.
3. The question or the answer quotes a line or a sentence (25 characters or more) of the ticket's own Decisions, automatic entries aside, or a line of a source that marks a chairman's decision.
4. The model's reply says the question falls on one of these: it has a required field, `never`, an item's id or `null`. A reply without the field, or with an id, parks.

1. **The run is held, not parked.** It stays running while `tickets.autoAnswerModel` (`haiku` by default) is asked through `claude -p`, with no tools, from these sources only: the ticket, its parent, the files attached to each (the plan among them), the `AGENTS.md`, `CLAUDE.md` and `README.md` of each repository the run made a worktree in, and the Decisions entries of the other tickets on the board. Automatic answers are taken out of every ticket's text first, so the model never answers from its own. Nothing is shown or counted as Needs you meanwhile. The prompt's own tags (`source`, `question`) inside the question or a source are made inert, so no text can pass for another source; a file whose name holds `"`, `<` or `>` parks the question.
2. **It answers only at the threshold.** The model must be at least `tickets.autoAnswerThreshold` sure (0.9 by default) and cite at least one source it was given. Anything else (a lower confidence, no source, a reply that cannot be read, a model that fails or takes over two minutes, a message herdr refuses, or a source that cannot be read: the ticket or its parent the tracker cannot give fresh, or an attached file or repository doc that is there and cannot be read) parks the run for a person exactly as before, and the board's log says why. An answer is never made from part of the sources, nor from the run's older copy of its ticket.
3. **The answer is written into the ticket, then sent.** The board writes it with the writer a person's answer goes through, under `## Decisions (automatic answer, <date>)`: the question, and an Answer bullet that ends `Answered automatically (97% sure). No person has seen it. Sources: <label> (<url>), ...`. A write the tracker refuses, or one another write holds, parks the question and sends nothing.
4. **The run carries on.** The message quotes the question and the answer with its sources, says where the entry is, and tells the worker it is not a person's decision: the worker lists it under "Decisions made without a person". A message herdr refuses parks the run; the entry stays, and the person's answer outranks it. The card shows `Answered automatically (97% sure): agent-org · from the parent ticket A11-429`, each source linked, and the Timeline says it too.

**How the entry ranks.** An entry headed `automatic answer` is the board's. It binds like a decision of the plan, and any entry of a person outranks it, whichever is newer. One that accepts a departure from a plan decision it quotes replaces that decision for the pull request it names. The worker, the planner and the reviewer are told so. It closes no pull request (`close_pr` takes a person's decision), and it supports no claim that a person decided something. An entry that answers a run's own question answers no reviewer's request for a decision; neither kind makes a plan stale, starts no round for a change of the Decisions, declines no finding and exempts no red check from the round cap. An overrule is a person's entry, and does all of these as any other.

**Overruling it.** A person overrules an automatic answer with the same call as above, while the run is still going. The board writes the person's answer into the ticket's Decisions under the question the automatic answer answered, and sends the run a message that a person overruled it: the run carries on with the person's answer. The card then reads `Automatic answer overruled by a person`. An automatic answer is overruled once.

**The tally.** `GET /api/interventions` answers `autoAnswers` and `personAnswers` for each day beside the person-interventions: the questions answered automatically, and those a person answered through this call. Neither is in a day's `total`. The health number's title names them on a day that had any.

**Why it is off, and what turns it on.** Each switch turns on by default only by evidence, and each by its own: a replay of past questions a person already answered, the runs' own questions scored apart from the reviewers' asks (HEY-52).

`node scripts/evals/collect-auto-answers.ts` (`--org <name>`, repeatable, for an organisation beside the clones' owners) builds the set, and can be run again as history grows. It reads the reviewers' `needs a decision` reviews, repeats of one question on one pull request taken as one; the Question and Answer entries in tickets' Decisions; and the answered asks in `tickets/session-answers.json`. A reviewer's ask counts as answered by the session's answer that names its pull request, else by the first later entry of a person's in the ticket that names it or is worded as an answer, unless that entry states a time before the reviewer asked. Each case holds the sources as they stood when it was asked: every Decisions section stamped with that day or a later one is taken out, the repository's docs are read at the commit of that day, and the pull request's description is the edit current then. The rest of a ticket's text and its plan files are as they are now, which nothing holds the past of. A case whose ticket, plan or answer cannot be read is left out, and counted with the reason in `left-out.json`.

The set lives on the host, in `<stateDir>/evals/auto-answer/answered.json`, because atomaut is public and the questions, the answers and the tickets are the organisation's own. `node scripts/evals/replay-auto-answer.ts` (`--set <file>` for another set, `--jobs <n>` cases at once, four by default) puts each through the live gates that read the question, and the same prompt and threshold as a live run of its kind (the host file's `tickets.autoAnswerThreshold` and `tickets.autoAnswerModel`, or `--threshold` and `--model`), has a second model (`--judge`, `sonnet` by default) say whether what would be recorded agrees with the person's answer, and starts no case once `tickets.evalTokenCap` tokens are spent. The two gates on the run's state at that moment (the run has finished, no stand-off) are not replayed: that state was never stored for a past question, and leaving them out can only let more questions be tried, never fewer. Live runs keep both. A run's past question whose escalation item was not stored is not put to the model, since it cannot be told from one on the escalation list: the session's answers keep the item from HEY-52 on, and a Question and Answer in a ticket's Decisions hold none. It writes the full result beside the set, and the public part (ticket keys, kind, what came of each, how sure, whether it agreed, each kind's score and verdict) to `evals/auto-answer/result.json` in the checkout. The bar for each kind is at least 95% agreement on the questions it answers, on at least 20 of them: below 20, one answer moves agreement by more than 5 points. `IS_AUTO_ANSWER_ON_BY_DEFAULT` and `IS_AUTO_ANSWER_REVIEWS_ON_BY_DEFAULT` in `settings/setting-defaults.ts` are each true only when their own kind's checked-in score meets the bar, and a test holds them together. Each verdict says the agreement, the sample and by how much it misses.

## A reviewer's `needs a decision` answered automatically (HEY-52)

With `tickets.autoAnswerReviews` on (off by default, and apart from `tickets.autoAnswer`), a reviewer's `needs a decision` is tried before it becomes a Needs-you card. It shares `tickets.autoAnswerThreshold` and `tickets.autoAnswerModel`.

**What is tried.** All of these hold, checked in code before the model is asked:

- the run is finished, holds the pull request, and is no talk session or batch's run, with no stand-off, cap round or wait-cycle round, and its ticket is not settled;
- the verdict is the one posted on the pull request's head, not one the verdict door refused;
- it gives both readings and recommends Reading 2 (accept the departure), and its recommendation has no "if", "unless" or "otherwise";
- the decision it quotes is a line of the plan's decisions, and not of the ticket's Decisions;
- the decision and Reading 2 pass the list above of what is never answered;
- neither this head nor this decision has had an automatic answer, and the card does not already ask this verdict.

**What the model is asked.** A reviewer's ask has rules of its own (`auto-answers/review-prompt.ts`), not those of a run's question: no source states its answer, so the model says yes or no by judging the evidence shown, and no when it is missing or in conflict. The never list is the same for both. It is asked whether the evidence in the verdict and the pull request's description shows that the decision's premise is false, and whether accepting the departure goes against any line of the ticket's Acceptance, Done-when or Decisions. It reads the whole verdict, the description and the sources of a run's own question. It must answer yes, at the threshold, citing the reviewer's verdict: the worker under review writes the pull request's description, so an answer that rests on the other sources alone could accept the worker's own departure on the worker's own words. While it is asked, for at most two minutes, the card shows nothing under Needs you. Anything but a yes raises the card as before, and the board's log says why.

**What is recorded.** The reviewer's own Reading 2, word for word, as a `**Decision:**` bullet under `## Decisions (automatic answer, <date>)`, with the pull request, its head, the decision it departs from, how sure the model was and the sources. The run's card shows it as it shows any automatic answer. The head is then reviewed again with it, which counts none of the run's rounds, and no worker round starts. The card for that verdict is held only until a re-review has looked at the head, for an hour at most: a reviewer that still asks reaches a person. A run's record holds one automatic answer, so a run that has had one for a question of its own, or for another of its pull requests, is not answered again.

**Overruling it.** Add a decision to the ticket, with `add_decision` in `atomaut mcp` or the board's decision route. One that opens `Overrules the automatic answer` (of one answer when it goes on `of <ISO time>`) marks the card `Automatic answer overruled by a person`. Any later decision of a person outranks the automatic entry, marked or not, and the board starts the round that applies it. A pull request that merged before the answer was overruled is not undone: that fix is a new ticket.

**The tally.** The answer counts in `autoAnswers`. A person's decision that lands on a run whose card asks a reviewer's question counts in `personAnswers`, once for each card.

## `check_in` lists the automatic answers (HEY-52)

`check_in` in `atomaut mcp` lists the automatic answers of both kinds since the last check-in, straight after the lanes: `Answered automatically since <time> (<n>), overrule what is wrong:`, then for each the ticket, the question's first line, the answer, how sure the model was, its sources and the call that overrules it. That is the answer route while the run can still take an answer to its own question, and `add_decision` for everything else. An overruled one says so and names no call. `detail: true` gives each whole. There is no part when nothing was answered, and a record that cannot be read says so.

The window opens at the last read, so nothing answered between two check-ins is missed and an answer is listed once. A `since` that is given and is earlier opens the window there, and lists those answers again; before the first read the default holds. The `add_decision` call names the time of the answer it overrules, so a ticket with several is not marked on the wrong one. The board keeps one time of last read, so when two sessions check in, each answer is listed to the first and the other asks with an earlier `since`. The board keeps the answers for 30 days in `tickets/auto-answers.json` in its state directory, so one whose run has left the board is still listed.
