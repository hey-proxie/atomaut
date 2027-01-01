# Troubleshooting

[Back to the README](../../README.md). `atomaut doctor` is the first thing to run.

| command | what it does |
|---|---|
| `atomaut doctor` | Checks Node, the launcher on `PATH`, the host file, `herdr`, the Linear key, and that `claude mcp list` shows `linear` connected. It checks whether each service is registered and answers on its port. For the web terminal, it checks that `tickets.terminal` is on this machine's loopback and that herdr web ui answers `/api/health` there. With the atomic reviewer, it checks that `codex` is on `PATH` and logged in (`codex login status`). For auto-update, it checks that the service is registered. A unit systemd will not load (`bad-setting`) is reported with the line systemd refused. The atomaut plugins are printed as one section each, in the order tracker, code host, publisher, reviewer, exposure and messaging: a header names the concern, the plugin, its state, its contract version and where its code lives (`tracker: linear (enabled, contract 1.2, plugins/linear)`), the plugin's own checks are indented beneath it, and the concern's row that summarises them closes it. A disabled plugin's section says what the board does without it, a concern with none is `publisher: none`, and a plugin that failed to load (the registry refused its package, it implements a contract major atomaut does not read, or its import or `create` threw) is a FAIL row in its own section with the reason and the fix, which the Settings page shows word for word. What the registry refused, which names no concern, is the section "refused by the registry". Doctor prints the fix for each check that fails, and exits 1 when any check fails. It checks each plugin `tickets.plugins` names, as a worker's session gets it: one that does not load, or whose declared contract does not match the host's keys, fails under its own name (`plugin <name@marketplace>`), and one that is fine is listed as ok. When Claude Code's install record cannot be read, each plugin is shown as not checked, which does not fail. The exposure plugin the host enables adds its own rows: with Tailscale, it checks tailscale (Running, with a DNS name) and each served port (its `tailscale serve` entry, that it is not on Funnel, and that it answers under the machine's name); with the local exposure, that the instance and the page answer on `127.0.0.1` and what the terminal address is. The messaging plugin adds its rows too (for Telegram: the token file is readable by no one else, and the chairman has paired). herdr's `claude` and `codex` integrations are a row each (`herdr claude integration`): a FAIL when outdated or not installed, with `herdr integration install <name>` as the fix. A row printed `WARN` is not a failure and does not change the exit code: `herdr version` warns when herdr is not the version this release pins, older or newer, with the steps a person takes to bring it there (a herdr upgrade restarts every pane, so `update` never does it); a missing herdr fails the `herdr` row, whose fix is `atomaut onboard` and the pinned download command for the machine, and `herdr plugin devswha/herdr-web-ui` is ok at its newest release tag, warns when the plugin is behind it or an older copy of it is still listed (naming `herdr plugin uninstall <id>`), and fails while the last `atomaut update` recorded a step that did not take for the newest release (naming the command and the last line of herdr's output). It also says how many releases behind the newest one the install is, and since when (`update lag`; it fails once the install has waited past `tickets.updateMaxDeferHours` and an hour's grace). `event loop` and `page reads` (HEY-28) are the last hour of what the instance writes each minute to `loop-minutes.jsonl` in its state folder, so they need no board key and outlast a restart: `event loop` fails when a minute with a run live had a request-thread p99 of 100 ms or more, and `page reads` fails when a route the request thread answers had a p99 of 200 ms or more over the hour in the board's own time. The wait on Linear is not counted in it: it is given apart (`Linear was slow` from a p99 wait of 1000 ms) and never fails the row. An hour with no run live, or no page read, prints a `live-run hour` warning in place of the rows it cannot judge. `page draws` (HEY-30) is the last hour of the draw times the board's own pages report to `page-draws.jsonl` under `tickets/` in the state folder, from a paired page only: it fails when a page's first loads had a p95 over 1000 ms, or when a navigation (a page drawn after another in the same tab) showed a skeleton. An hour in which no page reported prints a `draw-report hour` warning in its place, so nothing is measured while no board tab is being opened. It checks the `github/gh-stack` extension a worker's stacked pull request needs, for the workers' account, and fails with the install command when it is missing. Where a clone is on GitHub it also checks that GitHub makes stacked pull requests available to that repository: stacked pull requests are a GitHub preview, so a repository GitHub refuses is named, with the preview requirement (`stacked pull requests`). `herdr scope` passes when the herdr server of the instance's session runs in `atomaut-herdr.service`, and fails when it is inside the instance's cgroup or in the old transient scope, with the fix `atomaut start herdr --move`. It lists each live or parked run with the version of atomaut it started on beside the instance's (`A11-170: v0.273.0 (instance v0.280.0)`, or `all 2 runs are on v0.280.0`), fails the `plugin copy` row when a refresh rewrote the plugin folder a live run's session uses, and says a breaking update that is draining (`update drain`). The `ui build` row (A11-191) is `ok` when the build `/` is served from is there, and `ok` with "this version ships no UI build" for a release before the marker; it is a `WARN` when the running version's release ships a build and none is found, naming the folder it looked in, with `atomaut update` (which fetches it) as the fix, or `pnpm ui:build` in a checkout. The `test programs` row (HEY-238) appears only on a host with a clone whose `package.json` is named `atomaut`: it is `ok` with the path of `jq`, or a `WARN` that says `jq` is not on `PATH`, so atomaut's tests that run it skip there and only CI runs them, with the platform's install as the fix. `doctor --fix` leaves that install to a person. |

`atomaut doctor --instructions` is a separate, read-only report on which written rules of a repository are really enforced: [The instruction audit](instruction-audit.md).

## The watchdog and the board's health

The board keeps rolling figures of its own health and serves them at `GET /api/health` (A11-363), beside the event-loop readings and the calls that held the loop (A11-282): under `figures`, the event-loop lag p50 and p99 over the last minute and the last hour (`loop`), the synchronous calls that held the loop 100 ms or more in the last hour (`syncHolds`), the Linear and GitHub calls and how many failed per 100 over the last hour (`calls`), the time since a run last started, the queued entries that could start now and the free slots, why the board starts nothing on purpose when it does (`runs.holding`: an update draining, the instance stopping, a preflight failing, the queue paused, the host's load past its cores or the Claude allowance spent) and for how long, in ms, whatever reason it has given since (`runs.holdingForMs`, null when nothing holds) (`runs`), and the time since a `fill()` pass last completed with the reason the latest pass returned early, if it did (`fill`). A call fails when it did not reach the service or the service failed it (a reset socket, a timeout, a 429 or a 5xx; a `gh` that printed that); a 404 is the service answering. `watchdog` is the watchdog's record, absent until it has restarted the board once. The figures are as old as the board thread's last snapshot (`boardSnapshotAgeMs`), which a held board thread stops refreshing.

The watchdog is `atomaut ticket:watchdog`, run every minute by the `watchdog` service (a systemd timer, a launchd interval job on macOS), so a board whose loop is held cannot hold it. It restarts the instance when slots are free, a queued run has been startable for 10 minutes and nothing has started since (a run held behind a blocker, its files or a hold is not startable, so the time it waits is not a stall: the watchdog says in its log that it left such a board alone); when no `fill()` pass has completed for 5 minutes; or when `/api/health` has not answered for 30 s. It leaves alone an instance that is stopped, one that became active less than 2 minutes ago, and a restart's reason while a run is still starting (its agent is not open yet) for up to 2 minutes. Each restart is a line of the watchdog's log (`journalctl --user -u atomaut-watchdog` on Linux, `~/.atomaut/logs/watchdog.log` on macOS) with its reason, and is counted in `tickets/watchdog.json` in the state directory. A `watchdog.json` that cannot be read is never written over: the watchdog sets it aside as `watchdog.json.unreadable-<time>`, says so as an error, and starts a record of its own; until then the board asks for no defect ticket from it, and `doctor` and the sidebar say the record cannot be read. More than 2 restarts in one hour make the board ask its ticket writer for one defect ticket for that hour, however many restarts it holds. A restart keeps running runs running: the workers live in herdr's own service, the instance takes every pane herdr lists back when it starts, and an instance that is stopping starts nothing more and waits up to 15 s for runs whose agents are not open yet.

The board also keeps each stall in starting of a minute or more as a span in `tickets/stall-spans.json` in the state directory, counted by the same `noStartForMs` the watchdog uses (HEY-50), and `atomaut doctor` decides A11-364's check from it in the `A11-364 check` and `A11-364 record` rows: no board key or port is needed. The check passes when 7 days are covered and no span is over 10 minutes, fails on a span over 10 minutes (an open one is counted to now), and is not decided while the record covers fewer than 7 days or the board was down for longer than 10 minutes at a stretch.

**The board's own load (HEY-274)** is under `load` in `/api/health`: `minutes`, the bytes the board itself wrote and the longest its loop was held in each of the last five whole minutes, and `share`, its part of the host's disk writes and CPU over the last half minute, with the programs it runs counted. The sidebar and `board_status` show the last minute (`Board writes 1.2 MB/min; longest loop block 140 ms`). On a host with no `/proc`, such as macOS, only the loop's figure is known. `needs_attention` lists `board-load` when:

- the board writes over 60 MB a minute, as the mean of five minutes: look for a file in the state directory that is large and changes often;
- its loop was held 2 seconds or more in at least two of the last five minutes: `blocking` in `/api/health` names the calls that held it;
- it is the main cause of the host's disk or CPU pressure, for five minutes after that was last seen. No start is held for that pressure (`docs/guide/services.md`).

`atomaut doctor` and the board's sidebar show the figures, and flag a loop p99 over 100 ms (in either window), call failures over 1 in 100, and any watchdog restart in the last day.

## Every run waits on the Claude login

When the host's Claude login has ended, every worker opens at `Please run /login` and cannot work. The board does not read that as an idle agent, and does not restart it. It:

- holds every start (`queued, and the Claude login on <host> expired: run `claude auth login` on <host>` in the log and in `runs.holding` of `/api/health`; a talk session is a person's and is not held), so no new worker opens at the same screen;
- holds each worker whose pane is at the login screen as **Waiting: Claude login**, not Needs you and not restarted;
- shows one banner on the Runs page, and raises one `claude-login` item in `needs_attention`, in the same words: ``the Claude login on <host> expired: run `claude auth login` on <host>``. The item is for the chairman, and the operator does not act on it.

**What to do:** run `claude auth login` on that host. Within about a minute the board reads the login again. When it works, the banner and the item go by themselves, and each held run is queued again as `login-restored` with its Claude session, so a session that had started carries on with its context. A resume spends none of the run's fallbacks. A hold that a worker's pane raised also needs one small test call to the model to pass (at most every five minutes), because `claude auth status` can say logged in while the server refuses the login.

To stop this happening on an unattended host, use a token that does not end with an interactive login: [The Claude login on an unattended host](install.md#the-claude-login-on-an-unattended-host). `atomaut doctor` shows the `claude login` row (the login and when it ends) and the `claude token` row (whether the token is in place).

## A service keeps restarting

`atomaut doctor` shows a failing row `<name> restarts`, and each `atomaut update` says `the <name> service restarted <n> times in the last hour: <last error line>` while it lasts. Read the log the row names (`~/.atomaut/logs/<name>.log` on macOS, `journalctl --user -u atomaut-<name>` on Linux). Once the cause is mended, run `atomaut start <name>`; `atomaut stop <name>` stops it meanwhile. The counts come from samples the update takes, in `~/.atomaut/service-restarts.json`. With no sample from the last hour (updates are off, or the first run), a service that has run more than 10 times since it was loaded, last exited with an error and is not running is a warning row.

## A service stays failed

A unit of atomaut's that cannot work stops trying (HEY-296). It is then listed by `systemctl --user --failed`, and stays so.

- **It reached its limit.** `atomaut-chairman-listen`, `atomaut-otel-receiver`, the project's `event-receiver`, `atomaut-trace-publish-serve`, `atomaut-ui` and `atomaut-terminal` may start 20 times in an hour. `systemctl --user status <unit>` then says `start-limit-hit`.
- **It refused a setting.** The project's `event-tunnel` exits with status 2 for a setting no retry can mend, such as an exposure that serves on loopback only, and is not started again. On such a host the install leaves the tunnel out and removes one that is there, and `atomaut doctor` has an `event tunnel` row that names the setting that turns it on. The instance stops on a refusal the same way. It does not stop on a setting it does not know (HEY-399), which a roll-back can leave in `host.json`: it ignores the setting, and `atomaut doctor` has a `host setting <name>` row, a warning when a newer installed version knows the name and a failure when none does. Versions up to v0.468.0 do stop on a plugin setting they do not know.
- **It does not stop otherwise.** `atomaut-herdr`, `atomaut-instance`, the event tunnel, and the monitoring tunnel and Vector units retry for ever, and each unit file says why.

An `event-receiver` that reached its limit takes its `.socket` unit down too (`service-start-limit-hit`), since each delivery that waits on the port starts it again. Clear and start both units.

The receiver's `.socket` unit starts its service again when a delivery arrives, also after `stop` or `disable`. To keep the receiver off, run `systemctl --user disable --now` on both units.

A failed unit that systemd no longer knows (not found, and not failed), such as a transient unit of a test, is no longer an item of the board once its own host's board has said so ([how](monitoring.md)).

Going back to a version from before the socket needs one step by hand, because that version does not know the unit and its receiver cannot bind a port that is held: `systemctl --user disable --now` the `event-receiver.socket` unit, remove its file from `~/.config/systemd/user`, run `systemctl --user daemon-reload`, then `reset-failed` and restart the service.

To start one again, read why it failed, mend that, and clear the count:

```bash
journalctl --user -u <unit> -n 50
systemctl --user reset-failed <unit>
systemctl --user start <unit>
```

`atomaut start`, `atomaut reload`, `atomaut update` and the host's unit install clear the count themselves.

**The board lists it for as long as it is failed (HEY-330).** At each tracker refresh, an enabled unit in the user's systemd folder whose name starts with `atomaut-`, `monitoring-` or the project's unit prefix, and that is `failed`, is an item of `needs_attention`: the unit, the host, since when, and the last line its own process wrote (a line that may hold a secret is not quoted). So is a failed `static` service whose timer is enabled, such as the drained reboot, until its next run clears it (HEY-344). It goes when the unit runs, or it or its timer is disabled: a disabled, masked or transient unit, and a static one with no enabled timer, is not listed. For `atomaut-terminal` it also names who holds its port and, where this user can end that holder, gives the one command that hands the port over. Ask the person who uses the holder before you run it. The board itself runs none of it. Units of the system manager and launchd jobs on macOS are not listed.

Where the monitoring store is installed (`docs/guide/monitoring.md`), Grafana's **Stays failed** alert, which the board configured to read it also lists in `needs_attention`, names the host and the unit: it failed twice or more, or refused to run, and nothing has started it for 15 minutes. It ends when the unit starts or succeeds, and after 3 days for a unit that was removed. The board drops the item of a unit the auto-update service removed at its next refresh, where `tickets.monitoring.logs` is set. Run the store's install again after an update, so that the rule is loaded.

## The host file's format

`formatVersion` in `host.json` counts the shapes of the file (absent means 1). An update moves an older file, running each numbered migration once, and keeps the file as it was beside it, as `host.json.bak-format-<old number>-<time>`. The `host file format` row of `atomaut doctor` says the number.

- **The update says it did not migrate the file.** It waits while a run holds a version that cannot read the new form, or when the queue cannot be read, and the next update tries again. A run's version is its version folder's name, or, for a run on a checkout, the version in the checkout's `package.json` now. A run on a checkout at no release, such as `main`, holds the migration until it ends. It also leaves a file that is a link, is not JSON, cannot be written, or that the ticket settings refuse, and says which.
- **The row warns of a newer format.** The host was rolled back. The commands and the board read the file and ignore what they do not know; nothing lowers the number or undoes a migration. Update again.

The rule a release is held to is [ADR 0032](../adr/0032-the-host-file-only-gains-settings.md).

## A review is blocked

A run's card says ``review blocked: the reviewer could not run `<command>`: <reason>`` when its reviewer could give no verdict. The reviewer wrote why to `review-blocked.json`
in its checkout. The board starts no other reviewer for that commit by itself, since the next one would meet the same thing. The card also says who acts next:

- **The acceptance is at fault:** the board asks the worker, once, to change the acceptance and push. If the commit is the same an hour later, or no run holds the
  pull request, `needs_attention` lists it (`unread-pull`).
- **The host is at fault** (the checkout, the sandbox or the machine): `needs_attention` lists it at the board's next signal sweep, and no worker is asked.

**What to do for a listed one:** mend what the reason names, then have your own Claude session call `review(pull: "<address>", restart: true, confirm: true)`. A new commit
on the pull request starts a review by itself.

If the reviewer's file cannot be used, the board's log says why once, and the board prompts and replaces the reviewer as it does for one that wrote nothing.

## A green pull request has no reviewer

`needs_attention` lists (`unread-pull`) an open pull request of a finished run that the reviewer should be on and is not: its required checks are green, or the board could not read its whole check list, no review is posted at its head, and 30 minutes have passed since its newest check completed. The reason says which it is: the check list could not be read whole (and why), the reviewer's start was refused, the reviewer waits for room on the host, or nothing was recorded.

**What to do:** have your own Claude session call `review(pull: "<address>", confirm: true)`, which reads the checks afresh. For a list that cannot be read whole, nothing starts by itself until it can be. `pr` shows the same judgement in its `review gate:` line.

## The board's state and its files

The board keeps its state in `board.db`, a SQLite database in `<stateDir>/tickets/`. `queue.json` beside it is a short summary for other programs. Do not edit either by hand. To copy the state, stop the instance and copy `board.db` with `board.db-wal` and `board.db-shm` if they are there.

**The first start of a release with the database** moves the old `queue.json` in, compares what it reads back, and keeps the old file as `queue.v1.json`. You can delete that copy when you no longer want it.

**The operator's runs** are in `board.db` too, for 14 days. To print them, one JSON record a line, oldest first (before the first operator turn has moved them in, it says `no such table`):

```bash
node -e 'const{DatabaseSync}=require("node:sqlite");for(const{value}of new DatabaseSync(process.argv[1],{readOnly:true}).prepare("SELECT value FROM operator_runs ORDER BY at").all())console.log(value)' <stateDir>/tickets/board.db
```

The first operator turn of a release that keeps them there moves in the runs of `operator-runs.json`, in the state directory, and says how many in the board log. The file is left as it is, for an older release, which reads it again after a step back and does not see the runs recorded in the database. The runs that release records are not taken over when you update again, unless you ran `atomaut ticket:queue-export`: after that, whether or not you went back, the board makes a new database and moves the file in again, and the runs recorded only in the database it set aside are not taken over. Either way the operator may start a session early, or act once more on an item.

**To go back to a release from before the database:**

1. Run `atomaut stop instance`.
2. Run `atomaut ticket:queue-export`. It writes the whole queue into `queue.json`, where the older release reads it. The CI totals of finished tickets are left out, and that release reads those runs again.
3. Set `toolVersion` in the host file to the older release, or the next automatic update moves on again.
4. Run `atomaut update --version <the older release>`, then `atomaut start instance`.

If you skip step 2, the older release starts on the summary and shows runs without their details. Update again, and the board reads its database, as it was before you went back. What the older release saved meanwhile is not taken over: it is kept as `queue.json.older-release-<time>`.

**The instance does not start and names `board.db`:** the file is missing, or a newer release wrote it. Put the file back, or update to that release.
