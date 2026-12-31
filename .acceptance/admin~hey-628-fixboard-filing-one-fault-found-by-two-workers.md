https://linear.app/heyproxie/issue/HEY-628/fixboard-filing-one-fault-found-by-two-workers-is-filed-twice-when

Closes HEY-628

Two workers' findings of one fault are now filed as one ticket even when their titles share too little. Findings, or a finding and an open ticket, are at the same **place** when they share all three of: a file, a quoted name or code span of three words or more, and another path. The title rule and its thresholds are unchanged.

- Used for the findings of one pass, the held list and its actions, open tickets (title search, then a search for at most 3 of the finding's names) and filings another board sends.
- A held finding stores its place in `held-filings.json`.
- One worker's findings stay two: no chain of links, by title or by place, puts two of them in one group.

The narrowing of Done-when 1 (both marks, not either) is the planner's entry under "Decisions (the planner, 2026-12-31)" on [HEY-628](https://linear.app/heyproxie/issue/HEY-628/fixboard-filing-one-fault-found-by-two-workers-is-filed-twice-when): "a file with only one of those two marks does not join them".

## What proves each line

| Done-when | Proof |
| --- | --- |
| 1. The rule | `held/place.test.ts` (each mark taken away keeps a pair apart); `held/held.test.ts` (one finder, gathered, other class stay apart; a group keeps every id) |
| 2. Open tickets | `settle-group/same-defect.test.ts`; `sweep-drain.test.ts` "a finding at the place of one an earlier pass filed is not filed"; `tracker-write-route.test.ts` "covered by a ticket at the same place" |
| 3. The two findings word for word | `held/place.test.ts` "the two findings the a11ign board filed twice are one group, by their place and not by their titles"; "two different faults in one file stay two" |
| 4. Held findings on both hosts | `node scripts/trials/held-place-pairs.ts`, below |

`npm run check:changed` passed. A tracker's real search and markdown were not tried live: the open-ticket side is checked against stand-in trackers only.

## Pairs the rule joins

**Held findings: no new pair on either host.**

- This host, at the head: 65 held read, 1 with no text.
- `agents`, at 0528645c, run through this run's session ask: 232 held read, 4 with no text. It needed `ATOMAUT_HOST` set; the script's header now says so. Later commits add tests and stop title links chaining one worker's two findings; the second was not re-run there.

A finding with no text has no place, so it joins by title only.

**All findings (`--all`), beyond what Done-when 4 asks:** none on this host (244 read). On `agents` (440 read), 4 pairs. The first was read in full; the other three from their titles and shared marks only.

| Pair | Shared name | Why one fault |
| --- | --- | --- |
| A11-1094 / A11-1108 | "Read the wake-proof ledger that fleet:wake writes (#3227)" | The ticket's own pair: the same task imports the same path that is gone |
| A11-916 / A11-955 | "pnpm run verify" | Both: the org tool resolves to a stale checkout on the agents host |
| A11-920 / A11-960 | "AttributeError: module 'speech' has no attribute 'pre_speech'" | Both: replay tests error, not skip, on an older NVDA source |
| A11-920 / A11-991 | the same | The same fault, found a third time |

## Decisions made without a person

From the plan:

- Technical: both a name and another path are needed. Either alone joins different faults in this host's data.
- Technical: a command in a code span counts as a name. With another path also needed, leaving commands out changed no pair.
- Technical: the place is stored in `held-filings.json`, since the routes read only that file and a run's folder may be gone.
- Technical: a differently worded ticket is found by a second search for the quoted names, at most 3, to bound the tracker's calls.
- Technical: the place rule does not read a ticket the same worker's finding became (HEY-265).
- Technical: a finding joined in one pass gets a line with its title and finder, as before; its full text stays in its run's file.
- Technical: no ADR. The rule is one function and easy to change.
- Technical: the pair script is committed in `scripts/trials/`, since it runs on another host from the branch.
- Product: the comment on a joined ticket says the titles are alike or both name the same place, and that a person can file it by hand if it is another defect.

Made while building, each stricter than or filling in the plan:

- Technical: a file or path written inside the shared name (a quoted command) is that mark again, not a second one.
- Technical: the file as an import writes it, without its extension, is not "another path".
- Technical: tickets found by a name search are matched by place only, so the title rule reaches no more tickets than before.
- Technical: a place match is refused when a ticket's comment keeps another finding of the same worker, not only when its description says so.
- Technical: no chain makes a group of one worker's two findings, title links included. On main this host's held findings have no such group, so it changes none of them.
- Technical: code spans are paired in one walk. The first pattern took 29 s on 4,000 backticks.
- Technical: on GitHub, whose alike search answers every open ticket, each name search reads that list again, at most 3 times.

## Found on the path

- The title match against open tickets can still write a worker's second finding on the ticket filed for its first (`alikeTicket`, `settle-group/same-defect.ts`). Read from the code, not run. It is left open because the plan keeps the title rule's behaviour there; filed through found-on-path.json.

## Break check

| Where | Fault | Result |
|---|---|---|
| src/ticket-mode/board-filing/gather/moved.ts:168 | drop `finding.item === undefined` from `&&` | NOT CAUGHT by 107 of 421 test files |
| scripts/trials/held-place-pairs.ts:26 | drop the guard `if (isAll)` | NO TEST |
| scripts/trials/held-place-pairs.ts:29 | drop `!written.has(id)` from `&&` | NO TEST |
| scripts/trials/held-place-pairs.ts:38 | invert `existsSync(path)` | NO TEST |
| scripts/trials/held-place-pairs.ts:47 | invert `escalation === null` | NO TEST |
| scripts/trials/held-place-pairs.ts:51 | invert `groupHeld([{ ...one, title: "first" }, { ...other, title: "…` | NO TEST |
| scripts/trials/held-place-pairs.ts:58 | invert `isAll` | NO TEST |
| scripts/trials/held-place-pairs.ts:60 | drop `one.place` from `&&` | NO TEST |
| src/ticket-mode/board-filing/held/place-findings.test.support.ts:10 | drop `"description": "**What:** `atomaut plugin install slack` is…` from the object | NOT CAUGHT |
| src/ticket-mode/board-filing/held/place-findings.test.support.ts:16 | drop `"description": "**What.** With `messaging.provider: \"voice…` from the object | NOT CAUGHT |
| src/ticket-mode/board-filing/held/place-findings.test.support.ts:22 | drop `"description": "`atomaut plugin install telegram` (printed …` from the object | NOT CAUGHT |

break-check: 309 faults, 60 chosen, 60 tried, 49 caught, 11 not caught, 0 not reached.

The 11 left cannot change the board's behaviour: `moved.ts` gives a detector's item a place it can never use, being a class of its own; `held-place-pairs.ts` is a trial script run by hand (run on both hosts, as above); the three descriptions are fixture text in pairs that must stay apart.

Pre-PR review: atomaut:clean-code-review ran on the whole diff; it changed: one repeated closure is named once, and one doc comment's grammar.

Outside-Region: .acceptance/admin~hey-628-fixboard-filing-one-fault-found-by-two-workers.md — the pull request's acceptance block
Outside-Region: .changeset/join-findings-by-place.md — the changeset the plan's follow-ups ask for
Outside-Region: src/ticket-mode/board-filing/held/place-findings.test.support.ts — the word-for-word findings of the tests
Outside-Region: src/ticket-mode/board-filing/moved-repository.test.ts — a finding held for another board keeps its place
Outside-Region: src/ticket-mode/board-filing/pending.types.ts — the type of the new optional field

Worked against the ticket as updated 2026-12-31T07:06:57.393Z

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-filing/held/place.test.ts src/ticket-mode/board-filing/held/held.test.ts src/ticket-mode/board-filing/paths-in.test.ts src/ticket-mode/board-filing/settle-group/same-defect.test.ts src/ticket-mode/board-filing/sweep-drain.test.ts src/ticket-mode/board-filing/moved-repository.test.ts src/ticket-mode/board-routes/tracker-write-route.test.ts src/ticket-mode/board-filing/descent/subject.test.ts
```
