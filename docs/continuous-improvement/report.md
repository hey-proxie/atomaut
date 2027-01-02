# Continuous improvement in Atomaut: the combined report

The eight initiatives of "Implement continuous improvement in Atomaut", read from their checklists on 2 January 2027. HEY-636 to HEY-640, HEY-642 and HEY-643 were Done; HEY-641 ends with the pull request that adds this page. Each checklist holds its ticket's requirements, decisions, tests and limits in full.

## What was built

| Ticket | Behaviour | Turned on by | Shortest offline reproduction |
| --- | --- | --- | --- |
| [HEY-636](HEY-636.md) | a scorecard of autonomy and quality in `atomaut retro` and on the Outcomes page | always, read-only | `node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/scorecard/scorecard.test.ts` |
| [HEY-637](HEY-637.md) | capture, replay and compare past tickets (`atomaut eval`), scored per [HEY-654](HEY-654.md) | a person; live runs need `tickets.evalLive` | `node src/bin.ts eval demo` |
| [HEY-638](HEY-638.md) | a project's principles and decisions reach planning, building and review | a repository's `.atomaut/` | `node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/guidance/decision-answers.e2e.test.ts` |
| [HEY-639](HEY-639.md) | `atomaut doctor --instructions` says which written rules are enforced | a person, read-only | `atomaut doctor --instructions` |
| [HEY-640](HEY-640.md) | the user journeys as a catalogue that runs offline | a person | `node scripts/journeys/run.ts` |
| [HEY-641](HEY-641.md) | a hard ticket built twice, the better one published | `tickets.competitive`, off | `node scripts/trials/competition.ts` |
| [HEY-642](HEY-642.md) | a repeated problem becomes a tested proposal | `tickets.improvements`, off | `node scripts/trials/improvement-walkthrough.ts` ([sample](walkthrough.md)) |
| [HEY-643](HEY-643.md) | merge queue batching, simulated and measured | nothing: there is no live code | `node scripts/trials/merge-batch.ts simulate` |

## Offline walkthrough

From a clone, with no provider, tracker or code host. Every figure they print about a gain is made up.

```bash
node src/bin.ts eval demo                          # a comparison gives a verdict, and refuses one on too little
node scripts/journeys/run.ts                       # the user journeys, on fakes
node scripts/trials/improvement-walkthrough.ts     # a repeated problem to a refused publication (needs bwrap)
node scripts/trials/competition.ts                 # the rules of a competition
node scripts/trials/merge-batch.ts simulate        # batching, on scenarios
```

## Measured, fixtures and projections

**Measured**, each as its checklist states it:

- The scorecard's baseline on the agents host, 26 December 2026 to 1 January 2027: 35.7 successful tickets a day, 81% first-pass approval, at least $10.47 a successful ticket at configured prices ([HEY-636](HEY-636.md)).
- The merge queue's delay and cost by repository, 12 to 29 December 2026 ([HEY-643](HEY-643.md)).
- The instruction audit of this repository ([HEY-639](HEY-639.md)).
- 20 pilot cases, 15 of them scorable ([HEY-654](HEY-654.md)).

**Fixtures:** the tests and journeys, on fakes and disposable repositories.

**Simulated or projected:** every verdict of `eval demo`, the competition simulator and the improvement walkthrough, and every row but the measured one of the merge-batch shadow report. **No measured figure shows that any of these eight changes made atomaut better.** No comparison on the pilot has run.

## What is off, and why

- **Live evaluation** (`tickets.evalLive`): it spends provider credits, and none of these tickets was allowed to.
- **Competitive builds** (`tickets.competitive`): they double the spending on a ticket and no measurement shows a gain.
- **Publishing a proposal** (`tickets.improvements`, `draftPulls`): nothing has qualified on a live evaluation.
- **Merge batching:** GitHub's queue owns the only landing path, and the measured history makes no case for it.

## Gaps across the set

- No live evaluation: the proposals, the competition and the judge have only met stand-ins or one local stand-in for the provider.
- The journeys run the tracker, code host, model provider and terminals as fakes, and macOS is unverified.
- The scorecard sees only linked escaped defects, and its human minutes are an estimate.
- The audit does not read a shell command typed in a session.
