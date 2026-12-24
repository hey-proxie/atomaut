# Why each cause has its model, effort and group

`src/failures/cause-declaration.ts` declares, for each cause the gate can raise, the group that sets how often it is offered again and the model and effort that answer it. This page keeps the reasons, as they were recorded when each was chosen. Read a cause's entry before you change its profile, and add your reason here when you do.

## `draft-awaiting-verdict`

`gpt-5.6-luna`, THE CHAIRMAN'S NAMED CHOICE (2026-09-17), not an inference. This first read
`gpt-5.4-nano`, reasoned from the naming convention that nano < mini < full and therefore that
nano was "the cheapest codex model" -- a guess about a price list this repository cannot see, and
it was wrong. The model to use is the one the person paying the bill names; the convention is not
evidence. Recorded because the next person to optimise this will be tempted by the same reasoning.

It is also what the box already ran, so this is not a change to the reviewers' model -- it makes
the existing choice EXPLICIT and per-cause instead of inherited from a global default in
~/.codex/config.toml that nobody picked for review work.

THE EFFORT IS THE CHANGE, and the risk there is asymmetric, recorded rather than argued away: the
box ran `model_reasoning_effort = "high"` globally. A verdict is the last gate before a product
path merges, and a reviewer that wrongly writes "convinced" merges bad code, which costs more than
any effort setting saves -- so this drops one notch to `medium`, not to `minimal`. If verdicts
start coming back shallow or wrong, that IS the measurement: raise it here and cite the PR.

## `draft-convinced-not-ready`

MEDIUM, and this is the cheapest thing the org does. The verdict has already been formed by
somebody else; this reads one comment, checks it names the current head, and marks the PR ready or
says why not. It is the smallest real decision in the pipeline and does not need more than that.

## `verdict-not-convinced`

HIGH, unlike its sibling above, and the asymmetry is the point -- but the asymmetry now has TWO
arguments behind it, because `notConvincedOrder` has two recipients and this rationale named only
the rarer one until #2017.

THE COMMON CASE IS THE OWNER REWORKING. Since #2001 the order is addressed to the session the PR's
`session:` label names, and its prompt tells that session the rework is theirs -- adjudicating is
explicitly NOT its call, since disputing the verdict is the escalation back to `product-manager`.
So for most instances the argument is `pr-checks-failing`'s, not a weighing one: reading a refusal
and fixing what it names is debugging against an argument, a cheap tier guesses, pushes, and
spends a full CI cycle per guess. The refusal on #1957 named a surviving mutant at a `file:line`;
there was nothing there to weigh and everything to fix correctly the first time.

THE UNLABELLED CASE IS THE ONE THAT WEIGHS. With no `session:` label the order goes to
`product-manager` and asks it to decide whether the objection stands, whether the row survives it,
and who holds the rework. Getting that wrong either abandons a good change or waves through one a
reviewer refused.

Both land on `high`, which is why the recipient split changed nothing here. It is recorded anyway:
a rationale that names one of two recipients is how a correct setting gets changed for a wrong
reason by the next person reading this table.

## `pr-checks-failing`

HIGH, because a red build is a debugging job and debugging is where a cheap tier wastes the most
time: it guesses, pushes, waits for CI, guesses again, and each cycle costs minutes of runner time
on top of the tokens. The failure that prompted this cause was a missing changeset -- trivial --
but the cause covers every red build, and nothing in the order says which kind it is.

## `pr-approval-not-counted`

HIGH, because the act is one routing decision and the job is WORKING OUT WHY. An approval GitHub
holds as `REVIEW_REQUIRED` has several causes -- a missing code-owner review, a stale or dismissed
approval, a rule this approval does not answer -- and each one sends the PR to a different fix.
The cheap tier routes on the first reason it sees, and a wrong route sends the PR back to a reviewer
who has already answered (#1249).

## `ready-queue-empty`

HIGH, and it is the most consequential judgment in the table. Promotion decides what the whole
engineering capacity does next, and the failure mode is not a wasted turn -- it is rows promoted
without a Region or an Acceptance, which is the `ready:audit` incident and costs every engineer
who then picks one up. Reading fifty rows to find the three that are genuinely ready is the work.

## `lane-backlog-unpromoted`

HIGH, and for the same reason as `ready-queue-empty`: this decides what a whole lane does next, and
a lane owner is the only person who can. Getting it wrong strands rows nobody else may touch --
which is exactly the state this cause was written for, with five publish-gated rows behind one
unanswered question.

## `chairman-blocked`

HIGH, because the output is a BRIEF FOR A PERSON and it is the only one in this table that leaves
the org. It must say what is waiting, what it blocks downstream, and the single next action in the
chairman's hands -- a vague one costs another day of eight rows standing still, which is what the
absence of any brief at all already cost.

## `chairman-answered`

SONNET AND LOW: the gate hands over the row and the two times it compared (the label, and the chairman's later event), and the
woken turn reads the row and does ONE of two writes -- takes `needs:chairman` off, or takes it off and applies it again with the
new act stated (#3390). Nothing is diagnosed; the judgment is whether the chairman's comment answered the ask.

## `org-stalled`

HIGH, and this is the one cause whose input is an ABSENCE. Every other profile here reasons over
something the gate handed it -- a diff, a verdict, a failing check. This one is handed the fact
that nothing fired, and has to work out which of a dozen possible reasons is true THIS time: a
label whose condition became true, a capability that recovered, a step that exists only as prose,
a session stopped behind a menu. Diagnosis from silence is the hardest reasoning in the table, and
getting it wrong means the org stands still for another two hours with everyone idle.

## `epic-unfiled`

HIGH. Reading an epic and deciding what rows it becomes is the judgment the whole queue rests on:
measured 2026-09-20, 16 of 17 open epics had zero sub-issues and the pool had ONE claimable row,
so the org read as out of work while nine fleet-gated epics sat unfiled. Splitting one wrongly
strands the work again in smaller pieces; splitting one well is what puts six engineers back to
work. Cheap is the wrong saving here.

## `epic-finished`

HIGH, and the reason is the same one `epic-unfiled` gives rather than a weaker version of it. The
cheap reading of "every child is closed" is "so close it", and the cheap reading is the WRONG one
half the time: the other answer is that the next tranche of rows has never been filed, which is
unfiled supply and worth more than the tidy-up. Telling those two apart means reading the epic's
scope against what its children actually delivered. A low-effort pass would close them all.

## `answer-owed`

ACTION, NOT JUDGMENT (#3652). A delivery is not an answer: the label stands until the addressee removes it, so
the order names something to DO and takes the twenty-minute cadence. As a judgment cause a delivery held the key
for two hours even when the label had come off and gone back on, so a question labelled inside that window never
woke the session it named (`product-manager/answer-owed/row-3566`, 2026-10-05: four deliveries two hours apart,
none at a label time). A label re-applied inside twenty minutes of a delivery still waits at most that long.
THE COST IS THE BREAKER: a label that stands unanswered is now offered every twenty minutes, and trips
`MAX_DELIVERIES` (and `escalateStuck`) about two hours in -- an unanswered question someone is stopped on.
HIGH, because the question is by definition one the asker could not resolve themselves -- it
reached another session precisely because it needed judgment. And someone is STOPPED waiting on
it: on 2026-09-20 a ruling sat unread for 6.5 hours while the asker re-posted five times.

## `blocked-unexaminable`

HIGH. Deciding whether a stale `blocked` label still holds means reading the row, finding what it
was waiting for, and judging whether that has happened -- measured 2026-09-20, eleven such rows
stood between the org and a full queue, one of them about code fixed the day before.

## `blocker-cleared`

HIGH, and the reason is `ready-row-unclaimed`'s rather than a weaker version of it: what this order
actually asks for is the ROW BUILT, and the only difference is that the session already holds the
claim. A cheaper tier would arrive at a row that has been parked for however long its blocker took
and has to re-establish what it was doing -- strictly more context to rebuild than a fresh claim,
not less. Measured 2026-09-22, #1908 sat with six rows queued behind it.

THE GROUP MOVED TO JUDGMENT FOR A SEPARATE REASON FROM THE PROFILE ABOVE (#2741): a claimed, no-PR
row whose declared blockers all close is a clearing that DOES NOT RECUR on its own -- the same shape
`row-branch-unshipped` was reclassified for, "its answer is durable". `blockerClearedOrders` now
backs its causeKey off the way `unclaimedBlockerClearedOrders` already does (`PROMOTION_ASK_OFFSETS_MS`),
and that ladder is keyed to `JUDGMENT_TTL_MS`, not `WAKE_TTL_MS`: an ACTION cause redelivers the
unstaged key every twenty minutes for the whole two-hour first window, hits `MAX_DELIVERIES` inside
it and escalates before the ladder's own silence ever begins. #1756 escalated twice in one day this
way, and answering `answer:ceo` correctly -- reading the row, confirming nothing changed, removing
the label -- is what RESET the counter and let the identical two-hour cycle restart from zero.

## `pr-green-unarmed`

HIGH, and the reason is the FORK rather than the act. Arming a pull request by hand is one command;
deciding WHICH of two situations this is, is not. One unarmed PR means that PR never got an arming
event; all of them unarmed means the arming credential is refusing and nothing in the repository
can arm anything until its pool returns (#1969, measured 2026-09-22: 28 minutes, two finished PRs
stranded, found by accident). Getting the fork wrong in the cheap direction arms one PR by hand and
leaves the outage running, which is the exact failure this cause exists to end.

## `claimed-row-amended`

SONNET AND MEDIUM, AND THE EFFORT IS THE ONE DECISION HERE. The order already names the marker and
quotes what the row now carries, so the woken turn is not diagnosing anything -- it reads one
constraint and decides whether the work in hand still satisfies it. That is judgment over a
handed-over fact, which `agent-practices.md` routes to sonnet, not the multi-step build
`ready-row-unclaimed`/`blocker-cleared` ask for: those two arrive at an EMPTY worktree and have to
build a row, while this one arrives mid-build with the context already loaded.

## `row-branch-unshipped`

SONNET AND MEDIUM, AND THE EFFORT IS THE DECISION. This order is NOT a build and must not be
priced as one: the work it is about already exists on `origin`, and the three exits the order
names -- open its pull request, delete the branch, rename it -- are each one command. What the
woken turn actually does is READ a diff and decide which of the three it is, over a branch and a
sha the order has already handed it. That is judgment over gathered material, which
`agent-practices.md` routes to sonnet, and it is the same shape as `claimed-row-amended` rather
than `ready-row-unclaimed`/`blocker-cleared`: those two arrive at an empty worktree and have to
build a row from a brief.

## `ready-row-incomplete`

SONNET AND LOW, AND THE ORDER NAMES THE ROW AND THE MISSING SECTION: the woken turn adds one `## <Field>`
heading (or takes `ready` off), which is amending a row, not building one (#2791).

## `closes-unresolved-repo-wide`

SONNET AND LOW: the gate hands over the PR set and how long it has stood; the turn reads GitHub's status and the
closer's last runs, and files a row or does not (#2823). Nothing is diagnosed from an absence.

## `primary-stale`

SONNET AND MEDIUM: the gate hands over the dirty paths and the shas (#2781); the turn decides whether the edits are
somebody's work to salvage before clearing them, which is judgment over gathered material, then runs one command.

## `host-units-stale`

MEDIUM, and the effort is deliberately NOT bought up to match the consequence -- which is severe.
The wrong call here DELETES A LIVE TIMER: `host:install`'s removal loop drops every installed
`a11ign-*` unit the tree does not ship, and a unit the tree has not shipped YET is a normal state
that reads identically to a retirement. This org has been one command from that twice (#1993,
#2002).

WHAT MAKES MEDIUM RIGHT ANYWAY: the hard part is not reasoning, it is TAKING A SECOND READING, and
the order's own prompt carries that as a procedure -- confirm no finding is a live orphan by a
route that does not go through the same reader, STOP and report if the two disagree, then run the
remedy and post whether any `REMOVED` line appeared. A bounded checklist with one real judgment in
it does not get safer with more reasoning effort; it gets safer with the second reading, which is
already required. Buying `high` here would be paying for thinking where the risk is actually in
looking.

sonnet AND NOT haiku, though, and that is the half that is not negotiable: telling a retirement
from a not-yet-shipped unit is judgment over gathered material, which is exactly where
`agent-practices.md` draws its line. The gathering is already done -- the findings arrive IN the
prompt.

ESCALATE HERE WITH THE RUN if a session ever gets this wrong, per this file's own rule. A wrong
call would be visible: a `REMOVED` line in an install the row says to post.

## `pr-review-blocked`

HIGH, for `pr-green-unarmed`'s reason with a sharper fork. The act is cheap -- one
`prompt:session` to a reviewer, or one routing decision -- and CHOOSING BETWEEN THEM is the whole
job. `AWAITING_REVIEW` means nobody has reviewed and the reviewer lane never saw it; `REFUSED`
means somebody did and said no. Reading the second as the first prompts a reviewer who has already
answered, which `agent-practices.md` records costing a cleared verdict and a re-derivation.

AND THE FORK HAS A THIRD ARM THAT ONLY READING CAN SETTLE, which is this row's own subject: a
`CHANGES_REQUESTED` may have been posted at a head the author has ALREADY fixed, because
`dismiss_stale_reviews` does not clear one. Routing rework for a refusal nobody still owes is the
failure #2049 spent seven hours in, and telling it apart means comparing the review's commit
against the current head rather than reading the verdict word.

`claude` AND NOT `codex`, although a reviewer may be the eventual actor. This order's recipient is
`product-manager`, which is a `claude` session; the reviewer is reached by a `prompt:session` it
sends, and that wake carries `draft-awaiting-verdict`'s codex profile on its own.

## `unclaimed-blocker-cleared`

MEDIUM, AND IT IS `blocker-cleared`'s PROFILE WITH THE EXPENSIVE HALF REMOVED. That one is priced
HIGH because what it asks for is the ROW BUILT; this one asks `product-manager` whether a row that
is now startable should carry `ready`, and the build -- if it happens at all -- is somebody else's
turn afterwards. The gate has already handed over the row, the set that cleared and any label
still hiding it, so nothing here is gathered and nothing is diagnosed from an absence: it is
judgment over material already in the prompt, which `agent-practices.md` routes to sonnet.

NOT HIGH, THOUGH `lane-backlog-unpromoted` IS, and the difference is the population rather than
the question. That cause hands a lane owner a WHOLE LANE to survey and a wrong call strands rows
nobody else may touch; this one is a single named row in the unlaned pool, where a wrong call
costs one row one tick -- the next clearing of a different set is a new causeKey and asks again.

## `pr-merge-conflict`

HIGH, for `pr-checks-failing`'s reason: the act is a rebase, and resolving a conflict is a judgment
about which side of each hunk wins. A cheap tier that guesses pushes a merge that still fails CI or,
worse, silently drops the other pull request's change -- #2203 conflicted on `work-gate.ts` and
`agent-practices.md` after #2205 landed, files whose every hunk carries a ruling.

## `trunk-red`

HIGH, for `pr-checks-failing`'s reason with a sharper edge: this is a red build on the branch every
other pull request merges onto, so a wrong guess costs a CI cycle for the whole org rather than for one
author. It is debugging against a failing test, which is where a cheap tier guesses, pushes, waits and
guesses again. NOT `opus`: `agent-practices.md` reserves it for reasoning a cheaper tier has MEASURABLY
got wrong, and no red trunk has been fixed on `sonnet`/`high` and recorded failing yet -- when one is,
raise it HERE with the run.

## `verdict-comment-unreviewed`

LOW, and `draft-awaiting-verdict`'s `medium` is the contrast. That cause asks for a REVIEW -- judgment
over a diff. This one asks the reviewer to re-post a verdict it already formed, through the one script
that turns a comment into a review (#2365): the judgment was spent, and what remains is getting a
first line right. `codex` and not `claude` because the recipient is `reviewer`/`reviewer-2`.

## `reviewer-auth-failed`

MEDIUM, and the recipient is `ceo`, so this is the profile a spawned worker would take if one ever were
(`ceo` is a standing decision-holder and is never spawned). The work is a BRIEF FOR THE CHAIRMAN: which
instances, on which signal, and the one action that fixes it -- a re-login of the reviewer's codex
account, interactive, so nothing here can do it. The reasoning is reading two signals the gate already
named, not diagnosing an absence, so `org-stalled`'s `high` would be paid for nothing (#2401).

## `awaiting-evidence-stale`

MEDIUM. The act is reading a short list and routing each entry: to the row's owner for a wait nobody
explained, to `orchestrator` when the run is a fleet or lab one, or nowhere when the evidence source
turns out to be stated after all. There is no build, no verdict and no state to re-derive -- the order
names the pull requests and the label's age -- so `high` would buy a longer look at a list.

## `disk-headroom-low`

MEDIUM, and the recipient is `ceo`, a standing decision-holder that is never spawned, so this is the profile
a spawned worker would take if one ever were (#2163). The gate has already read the filesystem and named which
resource is low; the work is choosing what to remove and whether the chairman must be told another way. That
is a short judgment over a stated figure, not diagnosis from an absence, so `org-stalled`'s `high` would be
paid for nothing.

## `tick-overran`

MEDIUM, and the recipient is `ceo`, a standing decision-holder that is never spawned (#3567), so this is the profile a spawned worker would
take if one ever were. AGENT-ORG#1208: ONLY A KILLED TICK WAKES NOW. A slow one is a comment edit on one standing row (`work-tick-health.ts`'s
`recordSlowTick`) that `ceo` reads daily, so this cause has no wake path for it and must not regain one; a refused write is retried and said by
`org-health`, never delivered as an order. `work-tick-health.ts` has found the marker a killed tick left and a killed tick wrote no cost line, so
the work is deciding which row owns the phase the lines before it show, a short judgment over stated figures.

## `repeating-log-line`

MEDIUM (#2848), and the recipient is `orchestrator`, so this is the profile a spawned worker would take if one ever were.
The gate has already normalised the journal, counted the run and quoted the line; the work is reading what the line
reports, then FIXING it or filing it `ready` or allowlisting it with a reason -- a short diagnosis from a stated line, and
not the diagnosis from an absence that `org-stalled`'s `high` is paid for.

## `backlog-aged-unpromoted`

MEDIUM (#2848). The gate has already established that the row carries no wait and no unpickable label and how long that
has been true; the act is promoting it or recording the wait as a field, a short judgment over one stated row.

## `claim-stalled`

SONNET AND MEDIUM, AND THE RECIPIENT IS THE HOLDER, so this is the profile a spawned worker would take if one ever were
(#2470; a nudge names a session that already exists and a release names nobody). The gate has already read the row, the
branch, the worktree and the interval, and the woken turn does one of three one-command things: commit or push what it
has, comment on the row, or write the reason it cannot in a FIELD. That is a short judgment over a stated fact, not the
multi-step build `blocker-cleared` asks for -- the session is mid-build with its context loaded -- and not diagnosis from
an absence, so `org-stalled`'s `high` would be paid for nothing.

## `hold-holder-idle`

SONNET AND MEDIUM, `claim-stalled`'s PROFILE (#4970): one cause for two recipients. The first is the HOLDER, a session that exists and has its context loaded; the woken
turn releases the hold or names why it stands in a field. The second is the seat that decides (`orchestrator`), who reads a pull request, its hold and what was already
asked, and either releases it with a reason on the pull request or takes the work over. Both are a short judgment over facts the order states; neither is a build.
ACTION, NOT JUDGMENT: the subject is a pull request the org already holds, so a drain does not withhold it.

## `verified-close`

SONNET AND MEDIUM (#1536). The gate has already read the claimant's own VERIFIED note and the idle interval; the output is
one close with a comment naming each Done-when item and its reading, or a statement of which item is not met. That is a
judgment over the row's own stated criteria, not a build, so `blocker-cleared`'s `high` would be paid for nothing.

## `row-off-board`

MEDIUM (#2075). The gate has already read each row's own Project membership and named the absent ones; the work is
boarding each at the Status its label says and declaring a release where there is none. The Status is a small
judgment over a stated label (`ready` -> Ready, `in-progress` -> In progress), not diagnosis from an absence, so
`org-stalled`'s `high` would be paid for nothing -- and not a bare relay either, since a row that carries no label
that names a Status has to be read to be placed.

## `pr-codeowner-review-missing`

HIGH. The order names the pull request; deciding what to do with it is reading a pipeline diff and
posting the review CODEOWNERS has been waiting on -- the one act `#1959` exists because nothing
else asks `ceo` to do. A wrong approval here is a merge queue and trunk-health check waved through
by the one reviewer #1756 makes load-bearing; a wrong refusal blocks the pipeline lane outright.

## `row-call-count-signal`

MEDIUM (#2691). The gate has already read each named row's session and its own call count; the work is
deciding whether that row is genuinely one unit or should be split -- a short judgment over a stated
number, not diagnosis from an absence, so `org-stalled`'s `high` would be paid for nothing.

## `answer-label-unexplained`

SONNET AND MEDIUM, `claim-stalled`'s PROFILE (#2711): the recipient is the row's own holder, so this
is the profile a spawned worker would take if one ever were, and the gate has already read the label,
the timeline and which session set it. The woken turn does one of two one-command things -- post the
question or remove the label -- a short judgment over a stated fact, not the multi-step build
`blocker-cleared` asks for, and not diagnosis from an absence, so `org-stalled`'s `high` would be
paid for nothing.

## `answer-given`

SONNET AND MEDIUM, `answer-label-unexplained`'s PROFILE (#3632): the recipient is the row's own holder, and
the gate has already named who answered, when, and which comment carries it. The woken turn reads that one
comment and resumes -- a short judgment over a stated fact, not diagnosis from an absence.
JUDGMENT, NOT ACTION, FOR `blocker-cleared`'S REASON (#2741): the clearing does not recur on its own, so
the order must go ONCE. An ACTION cause redelivers its key every twenty minutes while the gate keeps
emitting it; a judgment cause's two-hour TTL outlasts the gate's 90-minute window
(`ANSWER_GIVEN_WINDOW_MS`), so the one removal is ordered once and then falls out of the window.

## `ready-row-unclaimed`

The one most likely to need escalating, and deliberately NOT pre-escalated. Building a row is
multi-step, but the rule's bar for opus is "a cheaper tier has MEASURABLY got it wrong", and no
such measurement exists for this cause. Raise it here when one does, naming the run.

## `ready-row-unclaimable`

MEDIUM (#2845). The gate has already read the refusal and quoted it; the work is deciding whose tree it is and
whether the row should be claimed, re-laned or the tree released -- a short judgment over a stated fact, not
diagnosis from an absence. NOT `ready-row-unclaimed`'s `high`: that is a build, this is a queue-state decision.
JUDGMENT, NOT ACTION_START: it asks `product-manager` to look and decide, it starts no work, and a drain
(which withholds starts) is exactly when a stuck row should still be seen.

## `row-closed-under-open-half`

MEDIUM (agent-org#1060). Its own cause, not `ready-row-unclaimable`'s: that cause means a claim was refused, and this one means a row closed while one of its
halves is still open. The gate has already named the row and the pull request that still `Closes` it; the work is deciding whether to reopen the row, a short
judgment over a fact already in the prompt. JUDGMENT, NOT ACTION_START: it starts no work, and a drain is when a closed row with an open half most needs seeing.

## `ready-rows-untiered`

MEDIUM (#636), `ready-row-unclaimable`'s: the gate has already counted the rows and named them; the work is reading each row's Acceptance and
deciding whether it is mechanical and machine-checkable (`tier:haiku`) or not (`Tier: sonnet -- <reason>`), a short judgment over material in the order.
JUDGMENT, NOT JUDGMENT_START: it starts no work, and a drain (which withholds starts) is exactly when a stock of undecided rows should still be swept.

## `org-health`

HIGH (#2936), for `org-stalled`'s reason: three of the four signals hand the session a NUMBER that says something is not
happening (no merge in 3 h, a PR red for 2 h, a row refused for 2.6 h) and the work is finding which link is stuck. That
is diagnosis from an absence, and a wrong reading leaves the org idle with the signal already spent on it.
JUDGMENT, NOT JUDGMENT_START: it asks `ceo` to look, it starts no work, and a drain (which withholds starts) is exactly
when an org that is not landing anything should still be told.

## `org-retrospective`

HIGH (#2938). The gate has already computed every number; what is left is the part no script can do -- reading a number that is
worse than yesterday's and finding the CLASS behind it, then writing a row whose Acceptance is a test over a population rather
than over the instance (#2912 fixed one closed row and left every PR with no row going to the wrong reader). That is multi-step
reasoning, the same grade as `org-stalled`'s diagnosis, and it runs once a day, so the effort costs one turn rather than a stream.
JUDGMENT, NOT JUDGMENT_START: it starts no work itself, and a drain (which withholds starts) is exactly when the org should
still look at how it is doing.
