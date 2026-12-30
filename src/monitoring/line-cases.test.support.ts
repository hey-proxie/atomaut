/**
 * Journal lines and what they are counted as, read by Vector's own test and by the test of the board's rules for a host's own journal, so that both hold to the same cases.
 * @module
 */

import { ANSIBLE_INVOKED, DIFF_LINE, discarded, LAST_CURSOR, NETWORKD, NO_ROUTE, NO_SNAP_UPDATES, NO_UTMP_LOGOUT, OWN_INSTANCE, PAGE_TEST, PANE_GONE, PROCESS_FAILED, PWSH_ERROR, PWSH_WARNING, readError, RUN_SCOPE, sandboxDenied, SESSION_SCOPE, TERMINAL, TERMINAL_FAILED, TERMINAL_RECOVERED, TYPED_TEXT, UPDATE, VECTOR, VECTOR_RETRY, VERDICT, WORKER_SCOPE } from "./line-cases/journal-messages.test.support.ts";

const PAGES = "announcement-emulator-frozen-pages.service";
const TMP_PRUNE = "a11ign-tmp-prune.service";
const access = (rest: string) => `192.0.2.2 - - [22/Dec/2026 21:21:26] ${rest}`;
const denied = (profile: string) => `audit: type=1400 audit(1.2:3): apparmor="DENIED" operation="open" profile="${profile}" name="/etc/passwd" comm="${profile}"`;

/** What the kernel logs when a program under `profile` is started with a socket that `peer` holds. */
const socketDenied = (profile: string, peer: string) =>
  `audit: type=1400 audit(1798264980.211:263): apparmor="DENIED" operation="file_inherit" class="net" profile="${profile}" pid=3164479 comm="${profile}" family="unix" sock_type="stream" protocol=0 requested="send receive" denied="send receive" addr=none peer_addr=none peer="${peer}"`;
const INSTANCE = "agent-org-instance.service";

const DOCKER = "docker.service";
const docker = (level: string) => `time="2026-12-24T18:56:32.931079355Z" level=${level} msg="ShouldRestart failed, container will not be restarted" container=9485517e96c5 error="restart canceled" hasBeenManuallyStopped=true`;
const TRACE = "a11ign-trace-ingest.service";
const HUNG_UP = "http: TLS handshake error from [fd7a:115c:a1e0:ab12:4843:cd96:625a:9516]:49651: EOF";
const VECTOR_HTTP = '2026-12-24T21:38:59.642680Z  WARN sink{component_kind="sink" component_id=relayed_metrics component_type=prometheus_remote_write}: vector::internal_events::http_client: HTTP error. error=HTTP request failed: client error (SendRequest) error_type="request_failed" stage="processing"';
const TIMED_OUT = readError("192.0.2.204", "Connection timed out");
const RESET = readError("192.0.2.204", "Connection reset by peer");

const READER_LEFT = "http: proxy error: context canceled";

/** The lines of HEY-372 that are no error, word for word, apart from those `QUIET` holds already. */
const LAST_QUIET: readonly [string, string][] = [
  [UPDATE, DIFF_LINE],
  [UPDATE, `${VERDICT} - #        4  COULD NOT TELL whether it has one (a \`gh\` read failed). Nothing was posted; the door is safe to run again.`],
  [UPDATE, `${VERDICT} + echo "gh failed" level=error`],
  [TRACE, "ingest: 6 transcripts read, 672 unchanged, 981 events added, 0 failed, 10 messages held back (written in the last 5 minutes) level=info"],
  [OWN_INSTANCE, TYPED_TEXT],
  [OWN_INSTANCE, 'ticket:serve: operator: A11-941 pane w6EA:p1: typed text "From the owner: two things. (1) The real-units test of the follower leaves its failed unit loaded in the host\'s own systemd when its folder goes first: announcement-emulator-frozen-pages-follow-test-2967579 and -2990162 stood there as failed, with four error lines each in the monitoring."'],
  [OWN_INSTANCE, 'ticket:serve: board: A11-942 pane w6E8:p1: typed keys "Enter" to answer "Retry the failed command?"'],
  [OWN_INSTANCE, 'ticket:serve: board: A11-942 pane w6E8:p1: typed choice "1" for "The push was refused"'],
  ["snapd.service", NO_SNAP_UPDATES],
  ["tailscaled.service", HUNG_UP],
  ["tailscaled.service", "http: TLS handshake error from [fd7a:115c:a1e0::af01:ada1]:61181: EOF"],
  ["tailscaled.service", "http: proxy error: write tcp 127.0.0.1:54840->127.0.0.1:8787: use of closed network connection"],
  [VECTOR, "2026-12-24T21:38:59.642680Z  INFO vector::topology::running: Running healthchecks, none failed."],
  [WORKER_SCOPE, PWSH_WARNING],
  [WORKER_SCOPE, PWSH_ERROR],
  ["tailscaled.service", READER_LEFT],
  [INSTANCE, "ticket:serve: A11-942: run scope not made (its process ended first); there is nothing to put in a scope level=info"],
  [INSTANCE, "ticket:serve: board filing: A11-1017 is not related to A11-861: one of them is archived, so the tracker takes no link level=info"],
];

/** Lines that are a warning, neither an error nor info (HEY-372). */
export const WARNINGS: readonly [string, string][] = [
  [OWN_INSTANCE, PROCESS_FAILED],
  [VECTOR, VECTOR_HTTP],
  [VECTOR, VECTOR_RETRY],
  [DOCKER, docker("warning")],
  ["a.service", "the fetch failed, trying again level=warn"],
  ["a.service", "the fetch failed, trying again level=warning"],
  [OWN_INSTANCE, "ticket:serve: GitHub is not answering: 10 calls in a row failed, so it is asked again every 30 seconds until it answers level=warn"],
];

/** For each rule of HEY-372, a failure of the same unit that stays an error. */
const LAST_LOUD: readonly [string, string][] = [
  [UPDATE, "atomaut update: COULD NOT INSTALL the reviewers' door: install-reviewer-bin: source is missing"],
  [TRACE, "ingest: 6 transcripts read, 672 unchanged, 981 events added, 3 failed, 10 messages held back (written in the last 5 minutes) level=error"],
  [OWN_INSTANCE, "ticket:serve: A11-942: its run was not told that its process a11-942-19700 ended (herdr did not take the text: connection refused)"],
  ["snapd.service", "storehelpers.go:937: cannot refresh: connection refused"],
  [VECTOR, '2026-12-24T13:29:58.968159Z ERROR sink{component_kind="sink" component_id=logs component_type=http}: vector::sinks::util::retries: Sustained request failures. retry_attempt=10'],
  ["b.service", DIFF_LINE],
  ["b.service", TYPED_TEXT],
  ["b.service", PROCESS_FAILED],
  ["b.service", NO_SNAP_UPDATES],
  ["tailscaled.service", "http: TLS handshake error from [fd7a:115c:a1e0::af01:ada1]:61181: remote error: tls: bad certificate"],
  ["tailscaled.service", "http: TLS handshake error from 192.0.2.7:61181: EOF"],
  ["tailscaled.service", "http: proxy error: dial tcp 127.0.0.1:8787: connect: connection refused"],
  ["b.service", "http: proxy error: write tcp 127.0.0.1:54840->127.0.0.1:8787: use of closed network connection"],
  ["b.service", HUNG_UP],
  ["b.service", VECTOR_RETRY],
  ["b.service", PWSH_ERROR],
];

/** The real lines of HEY-364 that filled the error panels and are no error. */
const QUIET: readonly [string, string][] = [
  [INSTANCE, "ticket:serve: A11-942's plan: the board refused it (A11-942: the plan has no `## Ticket decisions` section), sent back to its planner (1 of 2) level=info"],
  [RUN_SCOPE, "Creating Scriptblock text (1 of 1): Set-StrictMode -Version Latest; throw 'failed'"],
  [RUN_SCOPE, "NamedPipeIPC_ServerListenerError: an error has occurred in the named pipe listener"],
  [INSTANCE, "change hints: GitHub event subscriptions are not enabled for this account (HTTP 403), so hey-proxie/atomaut is polled, and asked again once a day level=info"],
  [INSTANCE, "fill: 1 queued that the host cannot take now: A11-933 (needs 0.4 GB) level=info"],
  ["a11ign-chairman-listen.service", "poll failed (TypeError: fetch failed <- AggregateError: ); retrying in 1s level=info"],
  ["trace-ingest.service", "ingest: 4 transcripts read, 720 unchanged, 887 events added, 0 failed, 17 messages held back (written in the last 5 minutes) level=info"],
  [INSTANCE, "operator: run ended: 1 actions, 20 routed, 0 refused, $0.0010 on haiku (ok) level=info"],
  [INSTANCE, "HEY-349: ejected from the merge queue: ui, retrying (https://github.com/hey-proxie/atomaut/pull/2705): the failed jobs of its merge group were rerun before a worker is asked level=info"],
  ["atomaut-auto-update.service", "atomaut update: /home/u/.local/state/agent-org and /home/u/.local/state/atomaut are both there, so the state directory was not moved level=info"],
  ["atomaut-auto-update.service", "herdr's opencode integration is not installed: this host has no opencode level=info"],
  [TERMINAL, TERMINAL_FAILED],
  [TERMINAL, TERMINAL_RECOVERED],
  [NETWORKD, 'Interface "br-1bf58d0625df" not found.'],
  [INSTANCE, "ticket:serve: GitHub answers again, after 1 minute 0 seconds; 20 reads waited level=info"],
  [NETWORKD, `ERROR:Failed to get interface "veth073023a" status: Command '['/usr/bin/networkctl', 'status', '--', 'veth073023a']' returned non-zero exit status 1.`],
  ["atomaut-instance.service", "clone-install: hey-proxie/atomaut: failed: Command failed: git fetch (cut off by the board's stop) level=info"],
  [INSTANCE, "ticket:serve: the reviewer: run scope not made (its pane closed first); there is nothing to put in a scope level=info"],
  ["kernel", sandboxDenied("unprivileged_userns", "chrome")],
  ["kernel", sandboxDenied("unprivileged_userns", "chrome-headless")],
  ["kernel", sandboxDenied("unpriv_bwrap", "bwrap")],
  ["kernel", socketDenied("locale", "bwrap")],
  ["kernel", socketDenied("locale", "unpriv_bwrap")],
];

/** What the same programs still say as errors. */
const LOUD: readonly [string, string][] = [
  ["kernel", sandboxDenied("unprivileged_userns", "unshare")],
  ["kernel", sandboxDenied("unpriv_bwrap", "python3")],
  ["kernel", sandboxDenied("snap.thing", "chrome")],
  ["kernel", sandboxDenied("locale", "locale")],
  ["kernel", socketDenied("locale", "unconfined")],
  ["kernel", socketDenied("cupsd", "bwrap")],
  [DOCKER, docker("error")],
  [NETWORKD, 'Interface "eth0" not found.'],
  [INSTANCE, "ticket:serve: GitHub has not answered for 10 minutes 0 seconds, so meanwhile: the CI that pushes cost is not counted level=error"],
  [INSTANCE, "ticket:serve: the log of the job at https://github.com/o/r/actions/runs/1/job/2 could not be read: gh: Not Found (HTTP 404)"],
  [INSTANCE, "clone-install: hey-proxie/atomaut: failed: Command failed: git fetch"],
  [INSTANCE, "HEY-349: ejected from the merge queue: ui: the rerun did not pass (https://github.com/hey-proxie/atomaut/pull/2705) level=error"],
  ["a11ign-chairman-listen.service", "no good poll for 5 minutes, so messages are not heard: TypeError: fetch failed level=error"],
  [INSTANCE, "operator: run ended: 0 actions, 3 routed, 0 refused, $0.0000 on haiku (exit-nonzero) level=error"],
  [VECTOR, "Retrying after error. error=HTTP request failed: client error (SendRequest) retry_attempt=1"],
  ["some-other.service", TERMINAL_FAILED],
  [INSTANCE, "ticket:serve: the reviewer: run scope not made (herdr names no shell for the pane); the run is not in a scope level=error"],
];

/** Ansible's recap of one host (HEY-426), with how many of its tasks found it `unreachable` and how many `failed`. */
const recap = (unreachable: number, failed: number): string => `localhost                  : ok=21   changed=1    unreachable=${unreachable}    failed=${failed}    skipped=0    rescued=0    ignored=0`;
const FLEET_FOLLOW = "a11ign-fleet-cli-follow.service";
const WORKTREE_PRUNE = "atomaut-worktree-prune.service";
const FAILED_BRANCH = "admin/hey-454-fixmonitoring-a-plan-sent-back-and-a-failed";

/** Lines that say "error" or "denied" and are no failure, as `[unit, line]`. */
export const NOT_ERRORS: readonly [string, string][] = [
  [PAGES, access('"POST /api/log-route-error HTTP/1.1" 404 -')],
  [PAGES, access('"GET /assets/RouteErrorBoundary-CnOcsHkI.js HTTP/1.1" 200 -')],
  [PAGES, access("code 404, message File not found")],
  ["kernel", denied("who")],
  [PAGE_TEST, `${PAGE_TEST}: Failed with result 'exit-code'.`],
  [PAGE_TEST, "ConnectionResetError: connection reset by peer"],
  [TMP_PRUNE, "refused 12 path(s), each with its reason -- nothing here was removed:"],
  [TMP_PRUNE, "  /tmp/x  [aged] -- its owner could not be read"],
  ["node", "  /tmp/.org-sweep-ccl-review-QO1BBG  [aged] -- its newest write time could not be read, so it is not known to be cold level=info"],
  ["node", "  ...and 3 more [aged] -- its owner and filesystem could not be read level=info"],
  ["atomaut-worktree-prune.service", "refused 1 HELD worktree(s) -- each line says what holds it; nothing removed:"],
  ["atomaut-worktree-prune.service", "refused 1 DIRTY worktree(s) -- uncommitted or unmerged work, named, nothing removed:"],
  ["atomaut-worktree-prune.service", "refused 2 worktree(s) holding runs/ records not verified in the primary checkout (#1373) -- nothing removed:"],
  ...QUIET,
  ...LAST_QUIET,
  [SESSION_SCOPE, NO_UTMP_LOGOUT],
  ["ssh.service", NO_UTMP_LOGOUT],
  ["python3", ANSIBLE_INVOKED],
  ["python3", "ansible-ansible.legacy.command Invoked with cmd=echo 'the copy failed level=error'"],
  ...[SESSION_SCOPE, "ssh.service"].flatMap((unit): [string, string][] => [[unit, NO_ROUTE], [unit, TIMED_OUT]]),
  [SESSION_SCOPE, readError("fd7a:115c:a1e0::af01:ada1", "Connection timed out")],
  [FLEET_FOLLOW, recap(0, 0)],
  [VECTOR, LAST_CURSOR],
  [TERMINAL, PANE_GONE],
  [WORKTREE_PRUNE, `    ${FAILED_BRANCH} -- 14 tracked file(s), +198 -126; its branch adds no commit origin/main lacks -- the uncommitted change is ALL the work there is`],
  ...['its branch is "admin/fix-the-error"', "kept (/srv/refused/worktree)", "log: path=/var/log/exception.log rotated", "read 'docs/cannot.md'", "moved `./denied` aside"].map((line): [string, string] => ["a.service", line]),
];

/** Their nearest neighbours that are failures. */
export const STILL_ERRORS: readonly [string, string][] = [
  [PAGES, access('"GET /x HTTP/1.1" 500 -')],
  [PAGES, access("code 501, message Unsupported method")],
  [PAGES, "ConnectionResetError: [Errno 104] Connection reset by peer"],
  ["kernel", denied("snap.thing")],
  [TMP_PRUNE, "2 path(s) could NOT be removed and are still there:"],
  [TMP_PRUNE, "  [cause]: Error: ENOENT: no such file or directory"],
  ...["node", TMP_PRUNE].flatMap((unit): [string, string][] => [
    [unit, "1 path(s) could NOT be removed and are still there: level=error"],
    [unit, "  /tmp/x -- EACCES: permission denied, opendir '/tmp/x' level=error"],
  ]),
  ["a.service", "request refused 3 times"],
  ["a.service", "  at connect: connection refused"],
  [VECTOR, discarded('{"MESSAGE": 1')],
  ["b.service", LAST_CURSOR],
  ...LOUD,
  ...LAST_LOUD,
  ["b.service", NO_UTMP_LOGOUT],
  ["python3", "REFUSED, nothing was changed: the unit is running"],
  ["python3", "ansible-ansible.legacy.command failed: non-zero return code"],
  [FLEET_FOLLOW, recap(1, 0)],
  [FLEET_FOLLOW, recap(0, 1)],
  [FLEET_FOLLOW, recap(0, 10)],
  [SESSION_SCOPE, "error: mm_reap: child terminated by signal 9"],
  [SESSION_SCOPE, `${NO_UTMP_LOGOUT}: No such file or directory`],
  [SESSION_SCOPE, RESET],
  ["ssh.service", RESET],
  ["b.service", NO_ROUTE],
  ["b.service", TIMED_OUT],
  [SESSION_SCOPE, `${TIMED_OUT}: the request failed`],
  [SESSION_SCOPE, `error: ${NO_ROUTE}`],
  [TERMINAL, "herdr events: internal: the stream failed"],
  [TERMINAL, "herdr events: workspace_not_found: workspace w1K2 not found"],
  [TERMINAL, `${PANE_GONE}: connection refused`],
  [TERMINAL, `cannot reconnect: ${PANE_GONE}`],
  ["b.service", PANE_GONE],
  [WORKTREE_PRUNE, `${FAILED_BRANCH} -- its worktree could not be read`],
  [WORKTREE_PRUNE, `error: ${FAILED_BRANCH} is not a commit`],
  ["a.service", "read /srv/data: input/output error"],
  ["a.service", "Error:/srv/data is gone"],
  ["monitoring-tunnel.service", "monitoring-tunnel.service: Main process exited, code=exited, status=1/FAILURE"],
  ["a.service", "a.service: Control process exited, code=exited, status=200/CHDIR, result=1/EXCEPTION"],
  ["a.service", "[ERROR/MainProcess] boom"],
  ["a.service", "Tests: 3 failed/10 run"],
  ["a.service", "the read/write failed"],
  ["a.service", "result: passed/failed = 1/2"],
  [INSTANCE, "ticket:serve: A11-942: run scope not made (Call failed: Failed to set unit properties: No such process); the run is not in a scope level=error"],
  [INSTANCE, "ticket:serve: board filing: A11-1017 could not be related to A11-861: Linear answered 200: Access denied level=error"],
  ["tailscaled.service", "http: proxy error: dial tcp 127.0.0.1:8787: i/o timeout"],
  ["tailscaled.service", 'control: lite map update error after 1m0s: Post "https://controlplane.tailscale.com/machine/map": context canceled'],
  ["b.service", READER_LEFT],
];
