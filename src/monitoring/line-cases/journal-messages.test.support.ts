/** The units and messages of a host's journal that both the line cases and the event cases are written from. */


export const PAGE_TEST = "announcement-emulator-frozen-pages-test-2595073.service";

export const sandboxDenied = (profile: string, comm: string) =>
  `audit: type=1400 audit(1766606280.123:4567): apparmor="DENIED" operation="capable" class="cap" profile="${profile}" pid=4242 comm="${comm}" capability=21  capname="sys_admin"`;

export const RUN_SCOPE = "agent-org-run-t-HEY-361-worker.scope";
/** A scope of `atomaut break-check` outside a ticket's run, and one inside it. */
export const BREAK_CHECK_SCOPES = ["atomaut-break-check-725778-2.scope"];
export const RUN_BREAK_CHECK_SCOPE = "agent-org-run-t_HEY_439_worker-cmd-17983000000007257782-break-check.scope";
export const TERMINAL = "atomaut-terminal.service";
/** The terminal's two events of one episode, as Ovis writes them. */
export const TERMINAL_FAILED = '{"time":"2026-12-24T15:54:17.288Z","event":"machine.local.failed","episode_id":"739d1fe5-6ecf-489e-b15c-f0bba275823b","operation":"snapshot","code":"refresh_failed","failures":1}';
export const TERMINAL_RECOVERED = '{"time":"2026-12-24T15:54:17.439Z","event":"machine.local.recovered","episode_id":"739d1fe5-6ecf-489e-b15c-f0bba275823b"}';

/** What the terminal writes when a pane closed between its list of the panes and its subscription to them (HEY-453). */
export const PANE_GONE = "herdr events: pane_not_found: pane w1K2:p1 not found";
export const NETWORKD = "networkd-dispatcher.service";

export const UPDATE = "atomaut-auto-update.service";
export const OWN_INSTANCE = "atomaut-instance.service";
export const VECTOR = "monitoring-vector.service";
/** What Vector says of a `text` from `journalctl` that is no record. */
export const discarded = (text: string): string =>
  `2026-12-26T02:00:37.348976Z ERROR source{component_kind="source" component_id=journal component_type=journald}: vector::internal_events::journald: Invalid record from journald, discarding. error=Error("invalid number", line: 1, column: 2) text=${text} error_type="parser_failed" stage="processing"`;
/** The last line `journalctl` writes as Vector stops: its place in the journal. */
export const LAST_CURSOR = discarded("-- cursor: s=c5aca644e6f04cd68239efba9b564b3a;i=29c849;b=cb05920ff3e44403a85241ef5b91330c;m=ad240ff612;t=6637fce85830f;x=2c2f8f78fe613ce2");
export const VERDICT = "atomaut update:   /home/ai/reviewer/bin/pr-review-verdict:";
export const DIFF_LINE = `${VERDICT} + #        4  COULD NOT TELL whether it has one, or what the named commit is (a \`gh\` read failed). Nothing was posted; the door is safe to run again.`;
export const TYPED_TEXT = 'ticket:serve: board: A11-942 pane w6E8:p1: typed text "From the board: this ticket\'s process a11-942-19700 failed and is not started again (exit 1). Its last log line: "[atomaut process 2026-12-24T21:18:30.648Z] failed: exit 1". Read more with `atomaut process log a11-942-19700`."';
export const PROCESS_FAILED = "ticket:serve: A11-942: its process a11-942-19700: failed (exit 1)";
export const NO_SNAP_UPDATES = 'storehelpers.go:937: cannot refresh: snap has no updates available: "core24", "hwctl", "snapd"';
export const VECTOR_RETRY = '2026-12-24T21:38:59.642712Z  WARN sink{component_kind="sink" component_id=relayed_metrics component_type=prometheus_remote_write}: vector::sinks::util::retries: Retrying after error. error=HTTP request failed: client error (SendRequest) retry_attempt=1';

export const WORKER_SCOPE = "agent-org-run-A11_943-1798145701474.scope";
export const PWSH_WARNING = "(7.6.6:8:80) [ScriptBlock_Compile_Detail:ExecuteCommand.Create.Warning] Creating Scriptblock text (1 of 1):";
export const PWSH_ERROR = "(7.6.6:C:80) [NamedPipeIPC_ServerListenerError:NamedPipe.Exception.Error] An error has occurred in PowerShell IPC listening thread on process: 4001466 in AppDomain: None.  Error Message: Operation canceled.";
export const OUT_OF_MEMORY = "Memory cgroup out of memory: Killed process 3929226 (Thread<01>) total-vm:55465536kB, anon-rss:25752kB, file-rss:59580kB, shmem-rss:16840kB, UID:1000 pgtables:1032kB oom_score_adj:500";

/** What sshd logs when a login with a terminal ends on a host with no `/run/utmp` (HEY-411). */
export const NO_UTMP_LOGOUT = "syslogin_perform_logout: logout() returned an error";
export const SESSION_SCOPE = "session-851.scope";

/** What sshd logs when reading from its client at `address` fails with `ending`: a client gone without closing the connection, as a laptop that sleeps does (HEY-438), or one that reset it. */
export const readError = (address: string, ending: string): string => `Read error from remote host ${address} port 49185: ${ending}`;
export const NO_ROUTE = readError("192.0.2.204", "No route to host");

/** Ansible's record of a command it starts, with the command's text in it (HEY-426). */
export const ANSIBLE_INVOKED = 'ansible-ansible.legacy.command Invoked with cmd=set -euo pipefail ... refuse() { echo "REFUSED, nothing was changed: $*" >&2; exit 1; }';
