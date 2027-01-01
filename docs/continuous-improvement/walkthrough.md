# HEY-642: the offline walkthrough

A sample of `node scripts/trials/improvement-walkthrough.ts`, run on 1 January 2027, with its evaluation report cut short. **Everything in it is simulated**: the send-backs, the cases and the repository are made up, and the builder passes a case only when its brief holds the added rule. The figures show that the chain runs and that `publish` refuses a simulated result. They are not a gain.

The score reads unknown because these three tickets have no other ticket to be compared with. [The guide](../guide/improvements.md) has the commands.

```text
[simulated] 1. The repeated problems (`atomaut improve rank`), from made-up review send-backs:
[simulated] Repeated problems, 2026-12-04 to 2027-01-01. These are associations, not causes.
[simulated] Impact: extra review rounds, the median of a ticket with the problem less the median without it. Human minutes are not known for every problem here, so none is ranked by them.
[simulated] 1. send-back:acceptance: sent back: acceptance
[simulated]    score unknown, 3 tickets: T-1, T-2, T-3
[simulated]    human minutes unknown, review rounds unknown, cost unknown
[simulated] 2. One rule tried on the first of them, on 6 holdout cases (`atomaut improve propose`):
[simulated] # Evaluation (simulated)
[simulated]
[simulated] **Simulated results: no model ran, and nothing here measures atomaut.**
[simulated]
[simulated] Verdict: **better**
[simulated]
[simulated] - the pass rate changed by +100.0 points over 6 paired cases (6 better, 0 worse, sign test p = 0.0313)
[simulated]
[simulated] - Baseline: c5b91d6dd0f61985514613b797d3dd4387dbed3e (c5b91d6); candidate: c87257786f518a06fbb2a53114b3b31e83d00eb9 (c872577)
[simulated] - Model: fake, effort high
[simulated] - Plan 3bf7dbe6d07d: held-out-pass-rate, a change of 10 points, 6 cases, 1 trials each, median cost up to +20%
[simulated] - The holdout set has been used 1 times on this host, each logged with its hypothesis
[simulated]
[simulated] …
[simulated]
[simulated] Verdict: **better**
[simulated]
[simulated] - the pass rate changed by +100.0 points over 6 paired cases (6 better, 0 worse, sign test p = 0.0313)
[simulated]
[simulated] - Baseline: c5b91d6dd0f61985514613b797d3dd4387dbed3e (c5b91d6); candidate: c87257786f518a06fbb2a53114b3b31e83d00eb9 (c872577)
[simulated] - Model: fake, effort high
[simulated] - Plan 3bf7dbe6d07d: held-out-pass-rate, a change of 10 points, 6 cases, 1 trials each, median cost up to +20%
[simulated] - The holdout set has been used 1 times on this host, each logged with its hypothesis
[simulated]
[simulated] ## Paired totals over 6 cases (simulated)
[simulated]
[simulated] | Measure | Baseline | Candidate | Change |
[simulated] |---|---|---|---|
[simulated] | Quality | 0.0% | 100.0% | +100.0 points |
[simulated] | Interventions | 0.00 | 0.00 | 0.00 |
[simulated] | Elapsed | 0s | 0s | +0s |
[simulated] | Tokens | 0 | 0 | 0 |
[simulated] | Cost (USD) | 0.00 | 0.00 | 0.00 |
[simulated]
[simulated] ## Evidence
[simulated]
[simulated] - Cases better, worse, tied: 6, 0, 0; sign test p = 0.0313
[simulated] - 95% interval of the change, in points: 100.0 to 100.0; standard deviation between cases: 0.0
[simulated] - Cases whose trials disagreed: baseline 0, candidate 0
[simulated]
[simulated] ## Trials that did not pass
[simulated]
[simulated] - H-1, baseline, trial 1: failed (the held-out tests did not pass)
[simulated] - H-2, baseline, trial 1: failed (the held-out tests did not pass)
[simulated] - H-3, baseline, trial 1: failed (the held-out tests did not pass)
[simulated] - H-4, baseline, trial 1: failed (the held-out tests did not pass)
[simulated] - H-5, baseline, trial 1: failed (the held-out tests did not pass)
[simulated] - H-6, baseline, trial 1: failed (the held-out tests did not pass)
[simulated]
[simulated] ## Cases
[simulated]
[simulated] | Source | Case | Quality | Interventions | Elapsed | Tokens | Cost (USD) |
[simulated] |---|---|---|---|---|---|---|
[simulated] | simulated | H-1 | 0.0% → 100.0% (+100.0%) | 0.00 → 0.00 (+0.00) | 0s → 0s (+0s) | 0 → 0 (+0) | 0.00 → 0.00 (+0.00) |
[simulated] | simulated | H-2 | 0.0% → 100.0% (+100.0%) | 0.00 → 0.00 (+0.00) | 0s → 0s (+0s) | 0 → 0 (+0) | 0.00 → 0.00 (+0.00) |
[simulated] | simulated | H-3 | 0.0% → 100.0% (+100.0%) | 0.00 → 0.00 (+0.00) | 0s → 0s (+0s) | 0 → 0 (+0) | 0.00 → 0.00 (+0.00) |
[simulated] | simulated | H-4 | 0.0% → 100.0% (+100.0%) | 0.00 → 0.00 (+0.00) | 0s → 0s (-0s) | 0 → 0 (+0) | 0.00 → 0.00 (+0.00) |
[simulated] | simulated | H-5 | 0.0% → 100.0% (+100.0%) | 0.00 → 0.00 (+0.00) | 0s → 0s (-0s) | 0 → 0 (+0) | 0.00 → 0.00 (+0.00) |
[simulated] | simulated | H-6 | 0.0% → 100.0% (+100.0%) | 0.00 → 0.00 (+0.00) | 0s → 0s (+0s) | 0 → 0 (+0) | 0.00 → 0.00 (+0.00) |
[simulated]
[simulated] results: /tmp/improvement-walkthrough-XXXXXX/state/tickets/improvements/2027-01-01T21-24-08-161Z-2483560
[simulated] simulated: better
[simulated] proposal: /tmp/improvement-walkthrough-XXXXXX/state/tickets/improvements/2027-01-01T21-24-08-161Z-2483560
[simulated] 3. Publishing it (`atomaut improve publish`), with drafts switched on in this made-up host file:
[simulated] refused: not published: simulated: better
```
