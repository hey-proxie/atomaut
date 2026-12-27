/**
 * Journal lines and what they are counted as, read by Vector's own test and by the test of the board's rules for a host's own journal, so that both hold to the same cases.
 * @module
 */
const PAGES = "announcement-emulator-frozen-pages.service";
const PAGE_TEST = "announcement-emulator-frozen-pages-test-2595073.service";
const TMP_PRUNE = "a11ign-tmp-prune.service";
const access = (rest: string) => `192.0.2.2 - - [22/Dec/2026 21:21:26] ${rest}`;
const denied = (profile: string) => `audit: type=1400 audit(1.2:3): apparmor="DENIED" operation="open" profile="${profile}" name="/etc/passwd" comm="${profile}"`;

const sandboxDenied = (profile: string, comm: string) =>
  `audit: type=1400 audit(1766606280.123:4567): apparmor="DENIED" operation="capable" class="cap" profile="${profile}" pid=4242 comm="${comm}" capability=21  capname="sys_admin"`;

/** What the kernel logs when a program under `profile` is started with a socket that `peer` holds. */
const socketDenied = (profile: string, peer: string) =>
  `audit: type=1400 audit(1798264980.211:263): apparmor="DENIED" operation="file_inherit" class="net" profile="${profile}" pid=3164479 comm="${profile}" family="unix" sock_type="stream" protocol=0 requested="send receive" denied="send receive" addr=none peer_addr=none peer="${peer}"`;

const RUN_SCOPE = "agent-org-run-t-HEY-361-worker.scope";
/** A scope of `atomaut break-check` outside a ticket's run, and one inside it. */
const BREAK_CHECK_SCOPES = ["atomaut-break-check-725778-2.scope"];
const RUN_BREAK_CHECK_SCOPE = "agent-org-run-t_HEY_439_worker-cmd-17983000000007257782-break-check.scope";
const INSTANCE = "agent-org-instance.service";
const TERMINAL = "atomaut-terminal.service";
/** The terminal's two events of one episode, as Ovis writes them. */
export const TERMINAL_FAILED = '{"time":"2026-12-24T15:54:17.288Z","event":"machine.local.failed","episode_id":"739d1fe5-6ecf-489e-b15c-f0bba275823b","operation":"snapshot","code":"refresh_failed","failures":1}';
export const TERMINAL_RECOVERED = '{"time":"2026-12-24T15:54:17.439Z","event":"machine.local.recovered","episode_id":"739d1fe5-6ecf-489e-b15c-f0bba275823b"}';

/** What the terminal writes when a pane closed between its list of the panes and its subscription to them (HEY-453). */
const PANE_GONE = "herdr events: pane_not_found: pane w1K2:p1 not found";

const DOCKER = "docker.service";
const NETWORKD = "networkd-dispatcher.service";
const docker = (level: string) => `time="2026-12-24T18:56:32.931079355Z" level=${level} msg="ShouldRestart failed, container will not be restarted" container=9485517e96c5 error="restart canceled" hasBeenManuallyStopped=true`;

const UPDATE = "atomaut-auto-update.service";
const OWN_INSTANCE = "atomaut-instance.service";
const VECTOR = "monitoring-vector.service";
/** What Vector says of a `text` from `journalctl` that is no record. */
const discarded = (text: string): string =>
  `2026-12-26T02:00:37.348976Z ERROR source{component_kind="source" component_id=journal component_type=journald}: vector::internal_events::journald: Invalid record from journald, discarding. error=Error("invalid number", line: 1, column: 2) text=${text} error_type="parser_failed" stage="processing"`;
/** The last line `journalctl` writes as Vector stops: its place in the journal. */
const LAST_CURSOR = discarded("-- cursor: s=c5aca644e6f04cd68239efba9b564b3a;i=29c849;b=cb05920ff3e44403a85241ef5b91330c;m=ad240ff612;t=6637fce85830f;x=2c2f8f78fe613ce2");
const TRACE = "a11ign-trace-ingest.service";
const VERDICT = "atomaut update:   /home/ai/reviewer/bin/pr-review-verdict:";
const DIFF_LINE = `${VERDICT} + #        4  COULD NOT TELL whether it has one, or what the named commit is (a \`gh\` read failed). Nothing was posted; the door is safe to run again.`;
const TYPED_TEXT = 'ticket:serve: board: A11-942 pane w6E8:p1: typed text "From the board: this ticket\'s process a11-942-19700 failed and is not started again (exit 1). Its last log line: "[atomaut process 2026-12-24T21:18:30.648Z] failed: exit 1". Read more with `atomaut process log a11-942-19700`."';
const PROCESS_FAILED = "ticket:serve: A11-942: its process a11-942-19700: failed (exit 1)";
const HUNG_UP = "http: TLS handshake error from [fd7a:115c:a1e0:ab12:4843:cd96:625a:9516]:49651: EOF";
const NO_SNAP_UPDATES = 'storehelpers.go:937: cannot refresh: snap has no updates available: "core24", "hwctl", "snapd"';
const VECTOR_HTTP = '2026-12-24T21:38:59.642680Z  WARN sink{component_kind="sink" component_id=relayed_metrics component_type=prometheus_remote_write}: vector::internal_events::http_client: HTTP error. error=HTTP request failed: client error (SendRequest) error_type="request_failed" stage="processing"';
const VECTOR_RETRY = '2026-12-24T21:38:59.642712Z  WARN sink{component_kind="sink" component_id=relayed_metrics component_type=prometheus_remote_write}: vector::sinks::util::retries: Retrying after error. error=HTTP request failed: client error (SendRequest) retry_attempt=1';

const WORKER_SCOPE = "agent-org-run-A11_943-1798145701474.scope";
const PWSH_WARNING = "(7.6.6:8:80) [ScriptBlock_Compile_Detail:ExecuteCommand.Create.Warning] Creating Scriptblock text (1 of 1):";
const PWSH_ERROR = "(7.6.6:C:80) [NamedPipeIPC_ServerListenerError:NamedPipe.Exception.Error] An error has occurred in PowerShell IPC listening thread on process: 4001466 in AppDomain: None.  Error Message: Operation canceled.";
const OUT_OF_MEMORY = "Memory cgroup out of memory: Killed process 3929226 (Thread<01>) total-vm:55465536kB, anon-rss:25752kB, file-rss:59580kB, shmem-rss:16840kB, UID:1000 pgtables:1032kB oom_score_adj:500";

/** What sshd logs when a login with a terminal ends on a host with no `/run/utmp` (HEY-411). */
const NO_UTMP_LOGOUT = "syslogin_perform_logout: logout() returned an error";
const SESSION_SCOPE = "session-851.scope";

/** What sshd logs when reading from its client at `address` fails with `ending`: a client gone without closing the connection, as a laptop that sleeps does (HEY-438), or one that reset it. */
const readError = (address: string, ending: string): string => `Read error from remote host ${address} port 49185: ${ending}`;
const NO_ROUTE = readError("192.0.2.204", "No route to host");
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

/** Ansible's record of a command it starts, with the command's text in it (HEY-426). */
const ANSIBLE_INVOKED = 'ansible-ansible.legacy.command Invoked with cmd=set -euo pipefail ... refuse() { echo "REFUSED, nothing was changed: $*" >&2; exit 1; }';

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

const FAILED_ID = "d9b373ed55a64feb8242e02dbe79a49c";

const DOWNLOAD = "update-notifier-download.service";
/** What systemd's line about a unit that starts or stops begins with, its id, and the event it is counted as. */
const JOB_LINES = [
  ["Starting", "7d4958e842da4a758f6c1cdc7b36dcc5", "log"],
  ["Finished", "39f53479d3a045ac8e11786248231fbf", "started"],
  ["Stopping", "de5b426a63be47a7b6ac3eaac82e2f6f", "log"],
  ["Stopped", "9d1aaa27d60140bd96365438aad20286", "log"],
] as const;
/** The line that begins with `verb`, of a unit whose description says "failed". */
const jobLine = (verb: string) => `${verb} ${DOWNLOAD} - Download data for packages that failed at package install time...`;

import type { EventCase } from "./line-cases.test.support.types.ts";

/** The kernel's lines of one kill in the cgroup `scope`: the one that names it, then the kill, said twice as a whole cgroup's kill says it. */
export const memoryKillLines = (scope: string): string[] => [
  `oom-kill:constraint=CONSTRAINT_MEMCG,nodemask=(null),cpuset=user.slice,mems_allowed=0,oom_memcg=/user.slice/user-1000.slice/${scope},task_memcg=/user.slice/user-1000.slice/${scope},task=MainThread,pid=3929226,uid=1000`,
  OUT_OF_MEMORY,
  `Tasks in /user.slice/user-1000.slice/${scope} are going to be killed due to memory.oom.group set`,
  OUT_OF_MEMORY,
];

/** Kills, as the scope each was in and how many errors it is. */
export const MEMORY_KILLS: readonly (readonly [string, number])[] = [...[...BREAK_CHECK_SCOPES, RUN_BREAK_CHECK_SCOPE].map((scope) => [scope, 0] as const), ["b.service", 1], ["agent-org-run-t-HEY-439-worker-cmd-1798300000000.scope", 1]];

/** A journal line's fields, and the event, level and unit it is counted as. */
export const EVENT_CASES: readonly EventCase[] = [
  { name: "a test unit's failure", fields: { message: "x", MESSAGE_ID: FAILED_ID, USER_UNIT: PAGE_TEST }, event: "log", level: "info", unit: PAGE_TEST },
  { name: "a unit's failure", fields: { message: "x", MESSAGE_ID: FAILED_ID, USER_UNIT: "b.service", _SYSTEMD_UNIT: "user@1000.service", _CMDLINE: "secret" }, event: "failed", level: "error", unit: "b.service" },
  { name: "a restart", fields: { message: "x", MESSAGE_ID: "5eb03494b6584870a536b337290809b3", UNIT: "c.service" }, event: "restart", level: "info", unit: "c.service" },
  { name: "a success", fields: { message: "x", MESSAGE_ID: "39f53479d3a045ac8e11786248231fbf", SYSLOG_IDENTIFIER: "d" }, event: "started", level: "info", unit: "d" },
  ...JOB_LINES.map(([verb, MESSAGE_ID, event]) => ({ name: `${verb} a unit whose description says failed`, fields: { message: jobLine(verb), MESSAGE_ID, UNIT: DOWNLOAD }, event, level: "info" as const, unit: DOWNLOAD })),
  { name: "the same words with no id of systemd's", fields: { message: jobLine("Finished"), UNIT: DOWNLOAD }, event: "log", level: "error", unit: DOWNLOAD },
  { name: "a start line at a priority of error", fields: { message: jobLine("Starting"), MESSAGE_ID: JOB_LINES[0][1], PRIORITY: "3", UNIT: DOWNLOAD }, event: "log", level: "error", unit: DOWNLOAD },
  { name: "a run scope's failure", fields: { message: `${RUN_SCOPE}: Failed with result 'oom-kill'.`, MESSAGE_ID: FAILED_ID, PRIORITY: "3", USER_UNIT: RUN_SCOPE }, event: "log", level: "info", unit: RUN_SCOPE },
  { name: "a unit's failure that states info", fields: { message: "it failed level=info", MESSAGE_ID: FAILED_ID, USER_UNIT: "b.service" }, event: "failed", level: "error", unit: "b.service" },
  { name: "a priority of error that states info", fields: { message: "x level=info", PRIORITY: "3", _SYSTEMD_USER_UNIT: "e.service" }, event: "log", level: "error", unit: "e.service" },
  { name: "a terminal failure at a priority of error", fields: { message: TERMINAL_FAILED, PRIORITY: "3", _SYSTEMD_USER_UNIT: TERMINAL }, event: "log", level: "error", unit: TERMINAL },
  { name: "the veth of an ended container, at a priority of error", fields: { message: 'Interface "veth073023a" not found.', PRIORITY: "3", _SYSTEMD_UNIT: NETWORKD }, event: "log", level: "info", unit: NETWORKD },
  { name: "a browser's refused sandbox at a priority of error", fields: { message: sandboxDenied("unprivileged_userns", "chrome"), PRIORITY: "3", SYSLOG_IDENTIFIER: "kernel" }, event: "log", level: "error", unit: "kernel" },
  { name: "a failed unit whose line is a browser's refused sandbox", fields: { message: sandboxDenied("unprivileged_userns", "chrome"), MESSAGE_ID: FAILED_ID, SYSLOG_IDENTIFIER: "kernel" }, event: "failed", level: "error", unit: "kernel" },
  { name: "a terminal's gone pane, at its own priority", fields: { message: PANE_GONE, PRIORITY: "6", _SYSTEMD_USER_UNIT: TERMINAL }, event: "log", level: "info", unit: TERMINAL },
  { name: "a terminal's gone pane, at a priority of error", fields: { message: PANE_GONE, PRIORITY: "3", _SYSTEMD_USER_UNIT: TERMINAL }, event: "log", level: "error", unit: TERMINAL },
  { name: "a logout record with no utmp, at its own priority", fields: { message: NO_UTMP_LOGOUT, PRIORITY: "6", _SYSTEMD_UNIT: SESSION_SCOPE }, event: "log", level: "info", unit: SESSION_SCOPE },
  { name: "a logout record with no utmp, at a priority of error", fields: { message: NO_UTMP_LOGOUT, PRIORITY: "3", _SYSTEMD_UNIT: SESSION_SCOPE }, event: "log", level: "error", unit: SESSION_SCOPE },
  { name: "a gone ssh client, at its own priority", fields: { message: NO_ROUTE, PRIORITY: "6", _SYSTEMD_UNIT: SESSION_SCOPE }, event: "log", level: "info", unit: SESSION_SCOPE },
  { name: "a gone ssh client, at a priority of error", fields: { message: NO_ROUTE, PRIORITY: "3", _SYSTEMD_UNIT: SESSION_SCOPE }, event: "log", level: "error", unit: SESSION_SCOPE },
  { name: "Ansible's record of a command at a priority of error", fields: { message: ANSIBLE_INVOKED, PRIORITY: "3", SYSLOG_IDENTIFIER: "python3" }, event: "log", level: "error", unit: "python3" },
  { name: "a priority of error", fields: { message: "x", PRIORITY: "3", _SYSTEMD_USER_UNIT: "e.service" }, event: "log", level: "error", unit: "e.service" },
  ...([
    ["a diff line", UPDATE, DIFF_LINE],
    ["a typed text", OWN_INSTANCE, TYPED_TEXT],
    ["a ticket's failed process", OWN_INSTANCE, PROCESS_FAILED],
    ["snapd with nothing to update", "snapd.service", NO_SNAP_UPDATES],
    ["Vector's warning", VECTOR, VECTOR_RETRY],
    ["the last line of the journalctl Vector reads", VECTOR, LAST_CURSOR],
  ] as const).map(([name, unit, message]) => ({ name: `${name} at a priority of error`, fields: { message, PRIORITY: "3", _SYSTEMD_USER_UNIT: unit }, event: "log", level: "error", unit })),
  ...([["warning", PWSH_WARNING, "4"], ["error", PWSH_ERROR, "3"]] as const).map(([kind, message, PRIORITY]) =>
    ({ name: `PowerShell's ${kind} in a worker's run scope`, fields: { message, PRIORITY, SYSLOG_IDENTIFIER: "powershell", _SYSTEMD_USER_UNIT: WORKER_SCOPE }, event: "log", level: "info", unit: WORKER_SCOPE })),
  { name: "PowerShell's error outside a run scope", fields: { message: PWSH_ERROR, PRIORITY: "3", SYSLOG_IDENTIFIER: "powershell", _SYSTEMD_USER_UNIT: "b.service" }, event: "log", level: "error", unit: "b.service" },
  ...([
    ["listener's cancelled wait", PWSH_ERROR, "3", "info"],
    ["script block that holds an error word", `${PWSH_WARNING}\n$ErrorActionPreference = 'Stop'`, "4", "info"],
    ["listener's other error", PWSH_ERROR.replace("Operation canceled.", "Access denied."), "3", "error"],
    ["other event", "(7.6.6:1:80) [PowershellConsoleStartup:PowershellConsoleStartup.Exception.Error] The shell could not start.", "3", "error"],
  ] as const).map(([kind, message, PRIORITY, level]) => ({ name: `PowerShell's ${kind} outside any unit`, fields: { message, PRIORITY, SYSLOG_IDENTIFIER: "powershell" }, event: "log", level, unit: "powershell" })),
  { name: "the kernel's out of memory kill, judged with the line that names its cgroup", fields: { message: OUT_OF_MEMORY, PRIORITY: "3", SYSLOG_IDENTIFIER: "kernel" }, event: "log", level: "info", unit: "kernel" },
  ...[...BREAK_CHECK_SCOPES, RUN_BREAK_CHECK_SCOPE].map((unit) => ({ name: `the failure of ${unit}, stopped on purpose`, fields: { message: "x", MESSAGE_ID: FAILED_ID, USER_UNIT: unit, PRIORITY: "4" }, event: "log", level: "info" as const, unit })),
  { name: "a failed scope that is not break-check's", fields: { message: "x", MESSAGE_ID: FAILED_ID, USER_UNIT: "a-break-check.scope" }, event: "failed", level: "error", unit: "a-break-check.scope" },
  { name: "a failed unit that states a warning", fields: { message: "it failed level=warn", MESSAGE_ID: FAILED_ID, USER_UNIT: "b.service" }, event: "failed", level: "error", unit: "b.service" },
];
