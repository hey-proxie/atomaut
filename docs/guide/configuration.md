# Configuration

[Back to the README](../../README.md). Part of [ticket mode](ticket-mode.md).

**Configuration** is machine facts only, in the host file `$ATOMAUT_HOST` names. Only `clones` is required, and it lists every repository
a worker can choose from:

```json
{ "clones": { "nbl-ui-netbox": "/path/to/nbl-ui-netbox", "platform-monorepo": "/path/to/platform-monorepo" },
  "tickets": { "max": 3 } }
```

**`mode`** is what a machine that also declares a project serves: `"org"` or `"tickets"`. A `tickets` machine gets only the units ticket mode uses
(the listener, the event receiver and its tunnel, the two prunes, the kernel reboot and the after-crash repair), and each update removes the tool's other
units from it, keeping a copy of each beside where it was. Without the key a machine is `tickets` only when it has a `tickets` block, no wake ledger and no
herdr `org` session; anything else, a doubt included, is `org`. **A new org machine that has never woken a seat has neither sign: set `"mode": "org"`.**

| key | |
| --- | --- |
| [`tickets.providers`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.provider`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.enabled`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.key`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.key.path`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.key.keychain`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.connectors`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.workingState`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.plannedState`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.tracker.takenStates`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.provider`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.enabled`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.identity`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.identity.<role>`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.identity.<role>.mode`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.identity.<role>.appId`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.identity.<role>.keyPath`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.identity.<role>.installationId`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.identity.<role>.slug`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.gh`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.gh.workers`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.gh.leads`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.gh.leadsHeader`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.gh.leadsWorkspaces`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.gh.leadsWorkspaces[].id`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.gh.leadsWorkspaces[].role`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.codeHost.stack`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.publish`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.publish.provider`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.publish.enabled`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.publish.run`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.publish.model`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.publish.effort`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.publish.connectors`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.reviewer`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.reviewer.provider`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.reviewer.enabled`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.reviewer.required`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.reviewer.fallbackEngine`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.reviewer.fallbackModel`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.provider`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.enabled`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.port`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.uiPort`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.terminal`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.tailnetPorts`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.tailnetPorts.ui`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.providers.exposure.tailnetPorts.terminal`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.max`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.port`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.uiPort`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.serve`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.servePorts`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.herdrSession`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.instance`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.worktreeRoot`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.linearKey`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.brief`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.review`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.plugins`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.deny`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.connectors`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.terminal`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.plan`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.planner`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.publish`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.writer`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.preflight`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.drafts`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.prReview`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.reviewer`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.pick`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.stallMinutes`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.overlapReserveMinutes`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.neverHold`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.idleFill`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.stallTimeoutHours`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.filing`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.operator`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.enabled`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.act`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.goal`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.afterHours`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.heldNotes`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.whenIdle`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.minHoursBetween`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.maxUsd`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.filePerDay`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.triage.queuePerDay`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.ciBudgetMinutes`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.ciHoldPublic`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.githubLineMinutes`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.openPullLimits`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.competitive`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.improvements`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.cloneOrganisation`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.updateMaxDeferHours`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.reviewComments`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.workingState`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.dependencyEpic`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.toolRepository`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.monitoring`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`tickets.eventSources`](../../src/ticket-mode/config-schema/config-schema.ts) | |
| [`stateDir`](../../src/ticket-mode/config-schema/config-schema.ts) | |

**Turning a setting on safely**

- [`tickets.drafts`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set it on one machine first. Its new runs show Awaiting review with no Approve, and their pull requests on GitHub are not drafts (`gh pr view <url> --json isDraft` gives `false`). Revert: remove the line, or set it `true`. Runs already opened ready are not changed back: they stay Awaiting review, and are reviewed and merged on GitHub, since the board offers no Approve for them.
- [`tickets.prReview`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set it on one machine, then check that a new run's folder holds `pr-review.json` and that its pull request's body has the `Pre-PR review:` line. Revert: remove the line. Runs already started keep the gate they were given.
- [`tickets.reviewer`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: one `reviewer-<n>` workspace per ready head in the `tickets` session, not one per watch; a reviewer's workspace closes within one watch of its verdict, and a merged or closed pull request's workspace and `~/reviews/<seat>` checkout are gone within one sweep (every 3 minutes), a line naming any uncommitted changes discarded with the checkout; a `no reviewer for <url>` line in the board's log names a refusal; each ready pull request has one review from the reviewer on its head (the reviewer App the host declares, by its slug; `a11ign-reviewer` when it declares none), and a `changes requested` review answered with no new commit asks for one more review of that head: a reply (from the board's own account or a person the org declares) posted after the review, or an edit of the pull request description since the reviewer last looked at the head (the reviewer is told the changed lines and the replies, and still reviews the whole diff). Each such re-review needs something new since the last, waits for the end of the run's round, and counts as one of the run's `MAX_FEEDBACK_ROUNDS` rounds: with none left the run is handed to a person and no reviewer starts. The board words it as `re-review asked by reply at <head>`, for either answer. **A `needs a decision` verdict a person has answered is reviewed again at the same head (HEY-100).** The answer is a change to the ticket's Decisions, or an ask of the run that the person's session answered, after the verdict. That re-review is no round of the run's and the round cap does not stop it; it waits only while the worker is working. A worker's own reply or description edit keeps the rules above. `review` with `restart: true` starts the same re-review by hand. **A re-review that stays not convinced at an unchanged head is a stand-off, and it is never lost (A11-290).** The verdict door refuses a second review at an equal patch (exit 3) and keeps a copy of the verdict file it refused beside it (`refused-<file>`); once the re-review's reviewer has ended, the board logs `rereview: still not convinced` with the reasons on the run, comments the result on the pull request (`rereview: still not convinced at <head>`, a comment of the board's own account that answers nothing), and routes the stand-off once for each head: to the planner first when the worker's reply disputes a decision of the plan or the ticket (it quotes a line of the decisions, or has a line that starts `Disputes a decision:` or `Plan cannot be met:`) or when the ticket's Decisions changed and summoned the re-review that stayed not convinced (a reviewer that denies a Decision it was given; the planner is shown the changed Decision at once, and may not change it), then to the worker. The planner's round (a review round that starts as the planner, with the review, the reply and the re-review) writes `standoff-decision.json`: it amends the decision in the plan, records it under "Decisions made without a person" and the board attaches the amended plan, after which the reviewer re-reviews the same head bound by the amendment (`rereview.planDecisions`, reviewer contract 1.10); or it upholds the decision. The worker's round carries the re-reviewer's reasons and must change the code, or the measurement or the evidence in the pull request description: the Stop hook refuses a `reviewed` that leaves every pull request at the same head with the same description, unless the worker stops on an item of the escalation list. Neither round counts toward `MAX_FEEDBACK_ROUNDS`. The A11-213 flag (a pull request changes requested for more than 30 minutes with no push and no run) waits for both routes, and then says what the reviewer and the worker last said and what the planner decided. `/api/interventions` (the health number, A11-257) also carries `standoffs` for each of the last seven days: the stand-offs settled with no person (a new head or an approval after one). They are in no total, since they are no intervention, and the pool bar says them after today's number. Revert: remove the line. Reviewers already running finish, and the sweep closes their workspaces and removes their checkouts once their pull requests have merged or closed.
- [`tickets.pick`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: the Pick view's count reads `assigned to you` by default and `open in team <key>` or `open in project <name>` with a team or a project, and the Anyone chip reads as that count. Revert: remove the line.
- [`tickets.stallMinutes`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: a `<key> has been idle for <n> minutes or more since it wrote working` line in the board's log, once per stall. Revert: remove the line.
- [`tickets.overlapReserveMinutes`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set it to `1` on one machine, queue two runs whose plans name the same two source files, and a third that names them too; once the second has waited a minute on the first, the third's card (which until the first ends reads `Waits on <first>`) reads, from the pass after the first has ended, `Reserved by <key> since <hh:mm> UTC: both touch <files>` and it starts only after the second; the second's card adds `Holds a reservation since <hh:mm> UTC`. A run held only by a reservation waits on files too, so it earns a reservation of its own after the same time, behind the older one. Revert: remove the line. Reservations already held end when the run starts or no longer waits.
- [`tickets.neverHold`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: on one machine set `["results/**"]`, restart the board, and queue two runs whose plans both claim `results/`; both start, and neither card reads `Waits on` or `Reserved by`. Revert: remove the line and restart the board; the next pass counts those paths again.
- [`tickets.idleFill`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set `{ "perDay": 1 }` on one machine with the ticket label set (`tickets.providers.tracker.ticketLabel`) and a ready ticket in Backlog or Todo (the label, an Acceptance and a Done-when section, no blocker, no `do not queue` label). Once free slots have stayed free for more than 15 minutes with no queued run able to start, the board's log reads `<key>: queued by=board reason=idle-fill on <model> at <effort> (priority <p>, 1 of 1 today)`, the run's timeline reads `Queued by the board to fill an idle slot`, and `board_status` and the Runs page read `Idle fill: 1 of 1 today`. With a second ready ticket, the next sweep queues nothing, the page reads `Idle fill: cap reached` and `needs_attention` lists `idle-fill-cap` naming the ticket that waits, until 00:00 UTC. Revert: set `{ "enabled": false }` (the fill is on when the key is absent, so removing the line does not turn it off); runs already queued stay on the board.
- [`tickets.stallTimeoutHours`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set `{ "run": 1 }` on one machine, and a run or pull request with no new event for an hour is listed by `needs_attention` as `stalled`, with its last event, its age and the tool to act with. This is the time since a target's last event, which is not the older, narrower "stalled" on a run's card (`tickets.stallMinutes`: a worker idle on its `working` note). A target that another item already explains (`ticketless-pull`, `needs-you`, `crashed`, a session ask, `not-merging`, `pull-conflict`, `pull-red`) is listed once, as that item. Revert: remove the line.
- [`tickets.filing`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set `{ "afterHours": 1, "dailyCap": 1 }` on one machine, and a `workflow-not-starting`, `ticketless-pull`, `stalled` or `round-not-done` item (a decision or feedback round dropped because its pull request merged before it ran, or a change of the Decisions no round could start for, whose pull request then merged, listed for 7 days or until its ticket is filed) of `needs_attention` that has been listed for an hour with no ticket naming its target is filed once by the board, as a ticket in the tracker's default state with the ticket label and a Decisions line `filed by the board from detector <kind>`; the next pass files nothing for it. A `round-not-done` item is not listed for a settled round: its pull requests are merged, no inline comment is left open, and the merged head was approved after what was asked, or the round was queued for a notice alone. `filing_dismiss` drops any listed item of these four kinds, held or not, by the id its `act` shows, and it is never filed. A second candidate that day is listed as `filing-held`. Held ones are filed on later days as the cap has room: released ones first, then by severity (`defect` and `silent-failure`, unmarked, `follow-up`, `docs`), the oldest first in each. A worker's finding, written to `found-on-path.json` in its ticket's folder, is filed the same way with a `related` link to the worker's ticket. An item or a finding about a repository held for a transfer is sent to the board that owns it, or held as `filing-held` naming that board, and is never filed here. Nothing the board files is queued, except for a ticketless pull request with changes requested at its head, or approved and conflicting: after 20 minutes at an unchanged head the board files a ticket for it and queues it, within the same `dailyCap`, and raises its card only when it cannot file or queue it. Revert: remove the line, or set `dailyCap` to `0`, which files nothing.
- `tickets.filing.gather`: a list of rules for the kinds of finding your project answers by a rule, so no ticket should be filed for one of them. Each is `{ "name", "repository", "title", "description" }`: `name` is the heading its findings are listed under, `repository` an `owner/name` or a clone key, and `title` and `description` regular expressions matched without regard to case (at least one; a match of either is enough). A finding that matches stays held, is never filed or queued by the board and takes no place under `dailyCap`; `filings` with `state: "gathered"` lists them, and `filing_merge` settles several under one ticket for the rule. Removing or narrowing the rule files them as usual. `tickets.filing.staleDays` (default 2) is the age in days past which a finding's ticket opens by saying how old it is. a11ign gathers a finding of `announcement-emulator` that names a saved page's number:

  ```json
  {
    "tickets": {
      "filing": {
        "gather": [
          { "name": "saved page", "repository": "a11ign/announcement-emulator", "title": "\\b1[89][0-9]{3}\\b", "description": "\\b(saved|frozen) page 1[89][0-9]{3}\\b" }
        ]
      }
    }
  }
  ```
- [`tickets.operator`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: with a red pull request or a crashed run listed by `needs_attention`, the board log shows an `operator: run ended: <n> actions, <r> routed, <x> refused, $<cost> on haiku (ok)` line within 30 minutes, and `board_log(kind: "operator")` lists each action it took with the model's reason; the `operator_runs` table of `board.db` holds the run with its cost ([how to print it](troubleshooting.md#the-boards-state-and-its-files)). Set `{ "runsPerDay": 1, "actionsPerRun": 1 }` first on one machine to see the caps hold: a second session the same UTC day does not start, and a second action is logged as refused over the cap. Revert: set `{ "enabled": false }`, or remove the line; actions already taken are not undone.
- [`tickets.triage`](../../src/ticket-mode/config-schema/config-schema.ts): With `act` off a run files, closes and queues nothing ([triage](triage.md)), but it spends. Canary: with findings held, set `{ "enabled": true, "goal": "<what the project is for>", "maxUsd": 12 }` on one machine and restart; within a few minutes of a run being due `board_log(kind: "triage")` reads `triage: started over <n> notes: <why>`, and at its end `would file <x> tickets and close <y> notes ... nothing was changed`, with every note still listed by `filings`. Then set `"act": true` once those numbers read right: the next run's line says `filed <x> tickets (<keys>), queued <y>, closed <z> notes`, and `filings` with state dismissed lists each closed note with a reason that starts `triage`, which `filing_reopen` undoes for 30 days. Revert: set `{ "enabled": false }`, or remove the block.
- [`tickets.monitoring`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: with the [monitoring stack](monitoring.md) installed, set it on the store host's board and restart: a unit made to fail 5 times shows as a `failure-repeats` item of `needs_attention` within a few minutes, and `atomaut errors` lists it. Revert: remove the line; the items are dropped at the next tracker refresh.
- [`tickets.eventSources`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: on a machine whose host file declares `events.source: "webhook"`, set `{ "<a name in clones>": "poll" }`, restart the board, and see that repository read `Polling: set to poll in tickets.eventSources` in "GitHub changes" on the Machine page, while a repository that has delivered in the last 7 days reads `Webhook`. Then set `"gh-listen"` for a repository with an open pull request of a run: it reads `gh listen: ...; listening to 1 of 1 open pull request`, or, for an account GitHub has not enabled, `Polling` with gh's refusal. Revert: remove the line and restart the board; every repository is `auto` again.
- [`tickets.ciBudgetMinutes`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set it low (`20`) on one machine, push a ticket's branch with a macOS job, and see its run's card read `CI: 1 push, 1 job, ~10 min` and, past the budget, `· over budget (20)`; the worker's pane gets the one `CI budget:` line, and at twice the budget, from jobs started after the board first read the ticket, the log says `Held: CI ~<n> min, over twice this ticket's budget of 20` and the run starts its next round a pass later. Revert: remove the line, or set it to `0`, which keeps the figures and stops the warning and the hold. The value is in force at the next sweep, with no restart. A public repository's run is only warned: set `tickets.ciHoldPublic` to `true` to see it held.
- [`tickets.ciHoldPublic`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: with a low budget on a public repository, the run past twice the budget keeps running; set `true` and the next sweep holds it, if jobs started since the board first read the ticket took it past a further whole budget. Revert: remove the line.
- [`tickets.githubLineMinutes`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set it to `1` on one machine while its organisation's jobs queue; within 5 minutes `check_in` reads `GitHub <organisation>: ... no new ticket starts there until jobs wait under 0.3 min` and a queued ticket's card reads `Waits for GitHub`. Revert: remove the line, or set it to `0`, which ends the hold at once.
- [`tickets.openPullLimits`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set `{ "<owner/name>": 1 }` for a repository with an open pull request; once the board has read its organisation, a queued new ticket of it reads `Waits for an open pull request to close`. Revert: remove the line.
- [`tickets.competitive`](../../src/ticket-mode/config-schema/config-schema.ts): A run that competes waits with the card line `Two builds compete: ...` ([which runs do](ticket-mode.md#a-hard-ticket-built-twice-hey-641)). Canary: before turning it on for the board, run one competition by hand with a fake builder, which calls no model, on a machine with `{ "enabled": true, "maxUsd": 1 }`: `node src/ticket-mode/competition/stage-main.ts <request.json> --fake '<shell script>' --fake-review '<shell script>'` (the request's fields are `StageRequest` in `src/ticket-mode/competition/stage.types.ts`; a reviewer's script reads its question on its input and prints its answer). It prints the result and leaves `record.json`, the two patches and the reviewers' findings in the request's `folder`. Without `--fake` the builders and reviewers are Claude Code on the board's account and spend up to `maxUsd`. Revert: set `enabled` to `false`, which also stops a competition that is running within 5 seconds, or remove the line.
- [`tickets.improvements`](../../src/ticket-mode/config-schema/config-schema.ts): The board starts no attempt, so the setting changes nothing a card shows. Canary: with `{ "enabled": true, "maxUsd": 1 }` on one machine, `atomaut improve propose --problem=<fingerprint>` with no `--patch` and no `--live` is refused for not being live, which asks no model ([improvements](improvements.md)). Revert: remove the line.
- [`tickets.cloneOrganisation`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set `true` on one machine whose account reads an organisation with a few repositories; within a few minutes each has a clone and a line in the board's log, with no restart. Revert: remove the line; the clones it made stay, and stay in `clones`.
- [`tickets.reviewComments`](../../src/ticket-mode/config-schema/config-schema.ts): Canary: set `[{ "author": "ci-bot", "startsWith": "Review finished" }]` (the login and the opening text your CI review comment uses) on one machine, and see a reviewed run whose pull request has that comment after its head and no approving review read `review comment by ci-bot at <head>, awaiting approval` where it read `review: none yet at <head>`. Its status stays Awaiting review and nothing merges on it. Revert: remove the line.

The Linear key is a personal API key, so ticket mode reads as you and needs no workspace admin. On macOS, store it once with
`security add-generic-password -a "$USER" -s agent-org-linear -w`, which prompts for it without echoing it.
