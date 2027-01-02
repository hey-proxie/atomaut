# atomaut

An AI agent organisation as a tool: rows, claims, the board, the merge queue and the wake gate, run against the repository it is installed in.

[![CI](https://github.com/hey-proxie/atomaut/actions/workflows/ci.yml/badge.svg)](https://github.com/hey-proxie/atomaut/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

## Contents

- [Install](#install)
- [Driving the board from an AI agent (MCP)](#driving-the-board-from-an-ai-agent-mcp)
- [Releases](#releases)

## Install

Install the newest release with one command. It uses no `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/hey-proxie/atomaut/main/install.sh | bash
```

It needs Node 24 or newer; the [Install](docs/guide/install.md) page lists every prerequisite. Then `atomaut onboard` sets the machine up. Each task has a short page of its own:

| page | what it covers |
|---|---|
| [Install](docs/guide/install.md) | the installer's prerequisites and what it changes, taking atomaut as a project's dependency, and what an install holds |
| [Onboard](docs/guide/onboard.md) | `atomaut onboard`, profiles, the host file, which project the tool serves, and which GitHub account each role calls as |
| [Services](docs/guide/services.md) | `start`, `stop`, `status` and `update`, auto-update, breaking releases, restarts that leave the workers alone, and the long-running processes a ticket owns (`atomaut process`) |
| [Ticket mode](docs/guide/ticket-mode.md) | the local board: picking, planning, the runs, review rounds, publishing, stacking, and [triage](docs/guide/triage.md) of the findings workers wrote down |
| [Elastic commands](docs/guide/elastic-commands.md) | a long command that takes more cores when the host turns calm, and gives them back: `budget run --elastic` and `budget share` |
| [Configuration](docs/guide/configuration.md) | the host file's keys, and turning a setting on safely |
| [Plugins](docs/guide/plugins.md) | the atomaut plugins behind each external concern, and `atomaut plugin` |
| [Voice cut-over](docs/guide/voice-cut-over.md) | moving a Mac from Voice Control and Shortcuts to the voice plugin, in four steps, each with its check and its way back |
| [Other machines](docs/guide/other-machines.md) | showing another machine's instance on this board, over SSH or https |
| [Troubleshooting](docs/guide/troubleshooting.md) | `atomaut doctor`, the watchdog and the board's health |
| [Monitoring](docs/guide/monitoring.md) | the optional self-hosted stack that counts failed units and repeated errors on each host, and how to install and remove it |
| [Working on atomaut](docs/guide/development.md) | the TypeScript source and the board UI package (`ui/`), [judging a change to atomaut](docs/guide/evaluation.md) with `atomaut eval`, and [ranking the problems that repeat](docs/guide/improvements.md) with `atomaut improve`, and [what each skill costs a ticket](docs/guide/skill-cost.md) with `atomaut skill-cost` |

## Driving the board from an AI agent (MCP)

`atomaut mcp` is a stdio MCP server over this machine's board. It gives an agent short tools in place of `curl` against `/api/*`, and the board's own actions in place of the page's buttons. It opens no port and keeps no state: it runs on the host, reads the instance's port from the host file and its key from the key file (mode 600), and calls the running instance's own API. Each answer is a few lines of at most about 2 KB; `detail: true` answers the full record as JSON of at most 200 KB, dropping whole items over that (the oldest, or the least urgent) and saying under `omitted` how many it dropped and how to read them. `board_status`'s detail leaves finished runs out unless `finished: true` asks for a page of 50 of them.

**It acts with the person's key**, so it is a person's tool: it refuses to start in a ticket run, and the ticket hook refuses a run that tries to start it or call its tools. Register it as `atomaut`: the hook refuses every tool of a server by that name. Tools that change the board, the tracker or the host need `confirm: true`, marked where they appear, and a refusal is the board's own sentence.

Add it from a laptop, over ssh, to the host the board runs on (here `agents-ts`):

```bash
claude mcp add atomaut -- ssh agents-ts atomaut mcp
```

The tools, by what they are for:

### Read the board and the host

| tool | what it answers |
|---|---|
| `check_in` | the first call of a check-in, one read in place of five: the lanes' counts and each item that needs a person in full; what changed since `since` (an ISO time or minutes back, 20 when not given); the runs under way, how long since each did something and what it waits for; each pull request the board holds, for how long and what it waits for, those held over 30 minutes at the very top; the queued runs that cannot start, and why, and each command's ask for cores that has waited 10 minutes and cannot start while the runs now live are live; the host's load, pressure, free memory and version; the errors that repeat; the results of the checks run here for other tickets (`check_here`) that ended since `since`, whole and newest first (at most 3, then a line each), and those under way; and every open pull request that is approved and neither armed nor in the merge queue, with what the queue last did to it, and every approved one whose head has had no check run for over 5 minutes, with what starts them. A source that does not answer in 8 s says so and the rest answers. It also says how many findings are held, how many of them are silent failures or defects, and how old the oldest of those is. |
| `board_status` | (`request: "<id>"` answers one new-ticket request whole, its full text included.) The board's state and the host's health: the 1-minute load against its cores (the board starts nothing while the load is past them), each atomaut service's state (one that is not running listed first, in capitals), the deployed version against the newest release, and when auto-update last checked. |
| `needs_attention` | session asks, Needs-you cards, new-ticket requests that failed and that nothing asks again (each with its failure and its text), running runs whose agent has sat idle at its prompt for over 10 minutes, crashed runs and what they hold, approved pull requests stuck out of the merge queue, a board that starts nothing it could, a free slot that has stood for 10 minutes beside queued runs none of which can start (with the file that holds the most of them), and pull requests that conflict or are red, each with the tool that acts on it. |
| `ticket` | one ticket's description and, with `text: true`, its Decisions, the rest of the description cut to fit, and its newest three comments, read through the board's tracker adapter; a ticket with no run on the board is read from the tracker instead of refused. Or `keys`, up to 20, in place of `key`: one line a ticket, in the order asked. |
| `search_tickets` | open tickets only, unless `state` is given; `state: "any"` includes closed ones, to check whether work was already done. |
| `run_log` | a run's log. |
| `board_log` | the instance's and the watchdog's own log lines, newest last, as the board reads them from the user journal (or, on macOS, the units' log files), so why the board starts nothing and the watchdog's restarts need no ssh: `since`, an ISO time or `30m`, `2h`, `1d` (an hour when not given, at most 7 days back), and `kind`, one of `fill`, `watchdog`, `reviewer`, `start` or `error`. |
| `errors`, `monitoring` | the units that failed or restarted and the errors that repeat, with counts, from the optional [monitoring store](docs/guide/monitoring.md), or, on a board that can reach none, from its own host's journal (at most 24 hours back): `since` (an hour when not given), `host`, `unit`. A worker reads the same with `atomaut errors`. `monitoring` gives the stored log lines or figures of every host that ships to the optional [monitoring store](docs/guide/monitoring.md#read-the-lines-and-figures): `read` (`logs` or `figures`), `host`, `unit`, `level`, `match`, `limit` for lines, `query` and `step` for figures, `since` and `until`. A worker reads the same with `atomaut monitoring`. |
| `retro` | where the time went and what keeps coming back, over `since` (7 days when not given, at most 17 back) up to `until`, each figure beside the period before and with the runs behind it (`detail: true` answers JSON): median and 9 in 10 per repository of queued, planning, building, waiting and the pull request stretches; send-backs by kind and reason; merge queue removals and the tests that did it twice; what the board warned of; and the files runs waited on. It files nothing. From a shell or a worker, `atomaut retro [--since=7d] [--until=] [--json]`. |
| `pane` | the end of a run's terminal pane with its status and any prompt it shows, leak-pattern matches redacted, and reads only: `key`, `lines` 1 to 200, default 40. |
| `pr` | a pull request's body, reviews, inline comments, changed files, checks, merge state, when and why the merge queue last removed it with the jobs that failed in that queue run and whether that run built an older head, that an approved head has had no check run for over 5 minutes, and the newest open pull requests that change the same files: an address, `owner/repo#n`, or `repo#n` for a repository the board works in. `failures: true` says why the red checks and the queue run failed, from the logs of the first eight, with tokens hidden. |
| `repo_file` | one file or folder of a repository of the board's organisation through the board's code host, at the default branch when no ref is given: `repository`, `path`, optional `ref`, optional `lines` such as `"200-"`. A file answers its lines verbatim up to 200 KB, cut by whole lines with the `lines` that reads the rest, a folder its listing, and a repository of another owner is refused. |
| `budget` | how many parallel jobs and how much memory the host has free now, whether it is calm, busy or under pressure and why, the leases that hold the rest, and the asks that wait for one; a run asks the same with `atomaut budget` (`budget run --name=<what> -- <command>` runs a heavy command under a lease, with `ATOMAUT_BUDGET_JOBS` and `ATOMAUT_BUDGET_MEMORY` set, and a command known to run one process is given one core; [`--elastic`](docs/guide/elastic-commands.md) lets a long command ask again for its share). A lease that has long held far less than it could is marked. |
| `config` | the host's settings by dotted path (`path`, such as `tickets.providers.tracker`), as the Settings page shows them, with secrets and key paths masked to whether they are set and whether the file exists, and says what puts each in force: a key read only when the board starts names `restart_board`; with `set` (any JSON value), `ticket` and `confirm: true` it writes one key of `host.json` through the Settings page's own writer: the old and new value are recorded in the ticket's Decisions first, the old file is kept as `host.json.bak`, the file keeps its mode, and a value the readers refuse writes nothing; without `confirm: true` a set is only a preview. |
| `doctor` | the host's `atomaut doctor` through the board, in a child of its own (up to five minutes), answering its FAIL and WARN rows with their fixes. |

### Act on a run

These are the board's own actions, as the page's buttons do.

| tool | what it does |
|---|---|
| `pane_input` | types into a run's terminal (`key`, exactly one of `text`, `keys` or `choice`, `confirm: true`): `text` is one line, typed and submitted to the agent ("continue", or an instruction) and refused while the pane shows a dialog; `keys` presses keys (`esc` interrupts a working agent); `choice` names one choice of the dialog the pane shows, by all its words or its first ones, such as "Yes, I accept", and the board moves to it and presses enter. It reaches a running run, or a finished one that still holds its workspace, records what was typed in the board log (kind `operator`) and the run's log, redacted, and answers the screen two seconds later. |
| `answer_session_ask`, `check_here` | `answer_session_ask` answers a session ask. `check_here` runs on this host a check another ticket needs seen here, by a verifier run of this host's board: `check` (each command and what a pass looks like), `from` (the ticket that asks, a label only, so another team's key is fine), `minutes` (1 to 60, 10 when left out) and `confirm: true` start it and answer its id; `id` alone reads its state, or, once it has ended, the result: one text of at most 4000 characters (`passed`, `failed` or `not run`, the release, each command with what it printed, no line that looks like a key or a token) that `answer_session_ask` takes unchanged. A command that did not run or printed nothing is `not run`. At most 2 at once. |
| `queue` | queues a run. |
| `retry` | starts a finished run's workspace again. A planning run that stopped at its plan has its finished workspace closed first, unless one of its worktrees holds a commit or a changed file. |
| `respond` | responds to a run. |
| `approve` | approves. |
| `stop` | stops a run, `confirm: true`. |
| `pause` | pauses, `confirm: true`; `unpause` resumes. |
| `remove` | takes a queued run off the board, `confirm: true`; it takes only a queued run and the board refuses any other with its reason, and it is refused while the ticket has an open pull request. |
| `dismiss` | takes a finished run off the board, as the card's Dismiss does, `confirm: true`; `key` also takes a new-ticket request's id, and `requests` a list of them: its ticket is put back and a parked workspace is closed, and the ticket, branch and pull requests stay; refused while the ticket has an open pull request, on the run's record or, when it holds none open, on the code host, and when the code host cannot be asked. |
| `close` | closes the workspace a finished run still holds, so `retry` can start it again, `confirm: true`. |

### Write to the ticket's tracker

These go through the board's tracker adapter, never a tracker client of the server's, and each needs `confirm: true`.

| tool | what it does |
|---|---|
| `add_decision` | appends a person's decision to the ticket's Decisions through the board's tracker. `findings` (ids of held filings) writes their whole texts into the same entry and takes them out of the queue naming the ticket; the 4,000 characters are for `text` alone. |
| `start_anyway`, `check_now`, `record_check` | `record_check` records the result of an After-merge check a person ran (`id` such as `HEY-467#1`, `result` `passed`, `failed` or `later`, one line of `evidence`, `confirm: true`, optional `who`; with `later` also `until`, a date at most 90 days on: the person's own check waits under Watching until then, with `evidence` as why, and comes back to Needs you on that day): it closes a person's check, or a parked `agent` check no verifier run will take, and prints the board's refusal for any other. `check_now` makes an open `agent` After-merge check that waits for its time due now (`id` such as `A11-1012#1`, `confirm: true`, optional `who`): its count of reads again stays, and a closed check, a board check, a person's check and one that waits for no time are refused by name. `start_anyway` starts a queued run that waits on files another run holds, as the card's Start anyway does (`key`, `reason`, `confirm: true`, optional `who`): the reason is recorded in the ticket's Decisions first, and the board refuses a run that nothing overlaps or that waits on a ticket or its plan. |
| `write_tickets` | hands the board's ticket writer a request (`request`, `mode: "quick"`, `placement: "auto"`, `confirm: true`), as the page's New ticket does, and answers the id of the request it made: it is counted as one ticket against `tickets.filing.dailyCap` and held while the tracker is near its issue limit, each refused with its sentence and nothing queued. `retry_of: "<id>"` instead of `request` asks a request that failed for good and filed nothing again with its own text, not counted against the cap, once. A run never calls it: a run writes `writer-request.json` in its ticket's folder (an array of at most 3 `{ "request": "..." }`, as `found-on-path.json` holds findings) and the board queues each entry once, within the same cap. |
| `file_ticket` | files a ticket (title, description, priority, parent, repo) in the parent's team, else `tickets.pick`'s, with the instance's ticket label (`tickets.providers.tracker.ticketLabel`); when `repo`, a clone key, names a repository the board holds because it moved, the ticket is filed on the board that owns it instead, or refused with where the repository went (see "[Other machines' instances](docs/guide/other-machines.md)"), as the board does with what a worker of such a run found on its path. `findings` (1 to 50 ids of held filings, or prefixes of at least 12 characters) files one ticket whose parts are their whole texts, each with its whole group, and they leave the queue naming it; `description` may then be left out. A filing that fails leaves them held. `filings` lists what the board holds instead of filing; `ids` lists only the groups that hold one of them, and `detail: true` gives each finding's whole text, severity, repository and the run that found it (up to 200 KB, naming the ids of the groups left out). `filing_release`, `filing_dismiss` and `filing_merge` release, drop and merge them; into a ticket's key, `filing_merge` takes one id. `filing_reopen` opens again a note the board's [triage](docs/guide/triage.md) closed in the last 30 days. |
| `move_ticket` | files a ticket of another board's repository on that board (`key`, `repo`, `state`, `confirm: true`), then comments on the ticket here, records the move in its Decisions, leaves it `Canceled` (or `state`) and takes its run, queued or parked, off the board; a ticket with no run is moved too. It refuses a starting or running run, a run with an open pull request or merged plan steps, and a closed ticket. `needs_attention` lists each queued run held for a moved repository, and each move left unfinished. |
| `comment` | posts a comment. |
| `set_state` | moves a ticket to a state by name. |
| `link` | records that one ticket `blocks` another, is `related` to it, or is a `duplicate` of it. After a `blocks` link the blocked ticket's blockers are read again at once, and the answer says when they could not be. |
| `unlink` | removes such a relation (key, other, kind, reason), such as a stale blocker, recording the removal in key's Decisions first and saying so when there was none. After a `blocks` removal the blocked ticket's blockers are read again at once, and the answer says when they could not be. |

### Act on a pull request

These go through the board's code host, as the workers' GitHub identity.

| tool | what it does |
|---|---|
| `close_pr` | closes one unmerged pull request (`pull`, ticket key, optional successor, `confirm: true`) only when the ticket's Decisions already hold a line that names it and says to close it (record one with `add_decision`); it writes the carry-over, the commits and files only its branch has with a compare link, into the ticket's Decisions BEFORE it closes the pull request with a comment naming where the work went. The branch is left in place. |
| `review` | starts the board's reviewer on the pull request's current head (`pull`, `confirm: true`), as `atomaut ticket:review` does, but inside the board; nothing is started for a head that has a review, a reviewer already, or required checks that have not settled green, and the answer says which. With `restart: true` it first retires a reviewer that is stuck, on a dialog for example, and clears the board's record of it, so another starts; one that is working is not retired. |
| `arm` | asks the arm bot (the repository's `auto-arm.yml`) to arm an approved, green pull request that sits out of the merge queue (`pull`, ticket key, `confirm: true`), with auto-merge, or with the stack merge for a stacked one; it is refused, naming every unmet condition, unless the pull request is open, into the default branch, approved at its head or at an equal patch, green on its required checks and carries no `hold:` label. It records the decision in the ticket's Decisions first, then waits up to 90 s and says whether the pull request reached the merge queue. It never merges, and the arm bot re-reads everything itself. It ends a hold `disarm` placed, once every other condition is met; required checks that only that hold keeps from green do not count. On a head not approved yet it ends that hold and asks the arm bot for nothing: the arm bot arms it once it is approved and green. |
| `disarm`, `hold_pr`, `release_pr` | `disarm` takes a pull request out of the merge queue (`pull`, `confirm: true`; `why` for a pull request of a run, recorded in that ticket's Decisions), says its place in the queue and the checks at its head before, and leaves auto-merge off and `hold:board` on, so nothing arms it again until `arm` does. A new commit or review does not lift that hold, and the head is still reviewed under it. It says when no approval covers the head. It is refused for a pull request that is merged, closed, or neither queued nor armed. `hold_pr` holds a ticket's open pull request on purpose (`pull`, `why`: one line saying what it waits for, `confirm: true`): it is made a draft with `hold:board` on, no reviewer starts for it by itself, and `why` is recorded in the ticket's Decisions. Only `release_pr`, or the pull request merging or closing, ends it. Unlike `disarm`, which stops the merge but not the review, it stops both. A worker holds its own pull request the same way with `pr:open --hold "<what it waits for>"`, and cannot release it. It is refused for a pull request of no ticket. `release_pr` releases a pull request held on purpose (`pull`, `confirm: true`; `why` is recorded in the ticket's Decisions): it marks it ready, ends the hold, says so in a comment, asks the arm bot when the head is already approved and starts the review, or says it starts once the required checks are green. Anything else that holds it goes on holding it, and the answer names it. It is refused for a pull request a person made a draft by hand on GitHub. It never merges. |
| `follow_pr` | hands the board a pull request that no ticket run opened (`pull`, `confirm: true`), and the board sees it through review: its reviewer starts once a head's required checks are green, as `review` does and with its refusals, and again for each new head, never twice for one. `needs_attention` lists it under needs you while its checks are red (named), it conflicts with its base, or its review asks for changes (with the review's first sentence). One that is red only on its description (the checks `.github/body-checks.json` lists) is told what to add to it, and once it is edited is listed under watching until the rerun fails or does not start. A head the merge queue throws out for failed checks is listed with the failed job and its first failing test and queued again once, when it is approved, green and held by nobody; a second removal of the head is yours, and a removal a person made is never undone. It ends by itself when the pull request is merged or closed, and `stop: true` ends it. With no `pull` it lists what is followed, one line each. Refused for a pull request of a run of the board, and for a repository outside the board's organisation. |

### The board, repositories and the host itself

| tool | what it does |
|---|---|
| `release_repo` | clears the board's hold on a repository (`repo`, the clone key), `confirm: true`. The board holds a repository when a run's push to it was refused twice for the access reason (a 403, or a refusal naming access), or when its clone's origin names a repository GitHub has moved (checked at most hourly, through the code host's `currentRepositoryName`): its queued runs stay queued, `board_status` and the card say why, and a run already running is not stopped. A passing push check clears a push hold by itself; a transfer hold clears when the origin names the repository's current name, and `release_repo` is refused for it while the origin still names the moved repository. The board also holds a repository the code host says it cannot push to (HEY-392); it clears that hold itself, and `release_repo` is refused for it (`POST /api/repo-holds/<repo>/release`). An archived repository is held the same way and says it is archived; `needs_attention` lists it only while a pull request is open in it or a run on the board whose ticket has not ended works there. A repository that is no longer in the host file's `clones` is none of these: the board releases its hold itself within a pass, and `release_repo` releases it whatever the kind (HEY-705). |
| `pair_code` | makes a one-time code that pairs a browser with this board's page, and answers the code, how many minutes it lasts (10), and the address of the page it is for: the exposure's tailnet address for the page (such as `https://<name>:9443/`), or the page's loopback address on a board served only on loopback. It asks the board for that address first (`GET /api/page-address`) and then the page's service for the code (`POST /api/pair-code`, as `ticket:pair` does), and mints nothing when the board cannot name its page. Type the code only into that address: another board refuses it. |
| `restart_board`, `set_max` | `restart_board` restarts the instance service, and the page's when it runs, from the MCP server's own process, then waits up to 90 s for the board to answer again, `confirm: true`; it is refused while any run is starting or running, naming each, and leaves herdr and the workers' panes alone. `set_max` sets how many runs the board works at once (`max`, a whole number of 1 or more), through the route the Settings page's number posts to, `confirm: true`; the board saves it and it wins over `tickets.max`, as `board_status` says. A run that only waits holds no slot, and lowering the number stops none. |

## Releases

**A tag is the release.** `v<version>` on this repository, with a GitHub Release carrying the `CHANGELOG.md` entry, and nothing is published to a registry. **A tag is never moved or deleted once a project can have pinned it**: a moved tag changes what a pinned project gets, so a mistake is fixed by the next version.

A release starts itself, on the merge that carries a changeset, and no pull request stands between the merge and the tag (a11ign/a11ign#3134, #3187); nobody dispatches anything:

1. A pull request that changes what a project gets carries a changeset (`pnpm run changeset add`). Merge it.
2. On that push to `main`, **release** waits for `gate` to have succeeded on that sha, then reads which changesets the last tag already consumed (the ones its commit deleted
   from its parent). If any other is pending it builds a **release commit** on top of the merge, carrying the last tag's version and `CHANGELOG.md` with `changeset version`
   run over the unreleased changesets, and pushes it as the tag `v<version>` with a Release carrying the changelog entry. The release commit is on no branch, so nothing is
   written to `main`, and nothing else is needed: no pull request per release, no token beyond the job's own. It refuses if `CHANGELOG.md` has no entry for the version or the
   remote's tags cannot be read, never forces the push, and holds `contents: write` and nothing else.
   **Two jobs follow the call and attach the board UI's build** (A11-191): `ui-build` (`contents: read`, runs the repository's code) finds the tag the push released (the `vX.Y.Z` tag whose commit has the pushed sha as its first parent, because the shared workflow reports no tag; a push that released nothing ends green), builds `ui/` at that tag and packs it, and `ui-attach` (`contents: write`, runs no repository code) uploads `atomaut-ui-<tag>.tar.gz` and then its `.sha256` to the Release, never replacing one. A re-run that finds both attached succeeds; one that finds only one fails and names it. The tag exists a few minutes before its UI build is attached, which is why an install or an update of a release in that window is refused and tries again.
3. **`main`'s `package.json` version and `CHANGELOG.md` lag the last tag**, and are left to: a project pins the tag's tree, which holds both, and the next version is computed
   from the tag. A later merge with no unreleased changeset cuts nothing, and the next one that carries a changeset is a different, later tag.

The tag is what reaches the running org: the host that runs the org runs the newest `vX.Y.Z` tag (`update-tool` checks it out), and `host.json`'s `toolVersion` pins one tag
instead, which is the whole of a rollback. A merge with a changeset is live about nine minutes after it lands (measured from the tag history on a11ign/a11ign#3443), and a merge
with no changeset is never tagged and so never live. A release therefore changes what a project's CI installs and what the running org does.

A project bumps its pin by editing the range in its `package.json` (`github:hey-proxie/atomaut#semver:^0.1.0`) in an ordinary dependency pull request and reading the
changelog it links. While the version is `0.x`, `^0.1.0` takes patches only, so a `minor` is the bump a project opts into.
