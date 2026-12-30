/** A journal line's fields, and the event, level and unit it is counted as. */

import type { EventCase } from "../line-cases.test.support.types.ts";
import { ANSIBLE_INVOKED, BREAK_CHECK_SCOPES, DIFF_LINE, LAST_CURSOR, NETWORKD, NO_ROUTE, NO_SNAP_UPDATES, NO_UTMP_LOGOUT, OUT_OF_MEMORY, OWN_INSTANCE, PAGE_TEST, PANE_GONE, PROCESS_FAILED, PWSH_ERROR, PWSH_WARNING, RUN_BREAK_CHECK_SCOPE, RUN_SCOPE, sandboxDenied, SESSION_SCOPE, TERMINAL, TERMINAL_FAILED, TYPED_TEXT, UPDATE, VECTOR, VECTOR_RETRY, WORKER_SCOPE } from "./journal-messages.test.support.ts";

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
