/**
 * Journal lines and what they are counted as, read by Vector's own test and by the test of the board's rules for a host's own journal, so that both hold to the same cases.
 * @module
 */
const PAGES = "announcement-emulator-frozen-pages.service";
const PAGE_TEST = "announcement-emulator-frozen-pages-test-2595073.service";
const TMP_PRUNE = "a11ign-tmp-prune.service";
const access = (rest: string) => `192.0.2.2 - - [22/Dec/2026 21:21:26] ${rest}`;
const denied = (profile: string) => `audit: type=1400 audit(1.2:3): apparmor="DENIED" operation="open" profile="${profile}" name="/etc/passwd" comm="${profile}"`;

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
  ["atomaut-worktree-prune.service", "refused 1 HELD worktree(s) -- each line says what holds it; nothing removed:"],
];

/** Their nearest neighbours that are failures. */
export const STILL_ERRORS: readonly [string, string][] = [
  [PAGES, access('"GET /x HTTP/1.1" 500 -')],
  [PAGES, access("code 501, message Unsupported method")],
  [PAGES, "ConnectionResetError: [Errno 104] Connection reset by peer"],
  ["kernel", denied("snap.thing")],
  [TMP_PRUNE, "2 path(s) could NOT be removed and are still there:"],
  [TMP_PRUNE, "  [cause]: Error: ENOENT: no such file or directory"],
  ["a.service", "request refused 3 times"],
  ["a.service", "  at connect: connection refused"],
];

const FAILED_ID = "d9b373ed55a64feb8242e02dbe79a49c";

/** A journal line's fields, and the event, level and unit it is counted as. */
export const EVENT_CASES: readonly Readonly<{ name: string; fields: Record<string, string>; event: string; level: string; unit: string }>[] = [
  { name: "a test unit's failure", fields: { message: "x", MESSAGE_ID: FAILED_ID, USER_UNIT: PAGE_TEST }, event: "log", level: "info", unit: PAGE_TEST },
  { name: "a unit's failure", fields: { message: "x", MESSAGE_ID: FAILED_ID, USER_UNIT: "b.service", _SYSTEMD_UNIT: "user@1000.service", _CMDLINE: "secret" }, event: "failed", level: "error", unit: "b.service" },
  { name: "a restart", fields: { message: "x", MESSAGE_ID: "5eb03494b6584870a536b337290809b3", UNIT: "c.service" }, event: "restart", level: "info", unit: "c.service" },
  { name: "a success", fields: { message: "x", MESSAGE_ID: "39f53479d3a045ac8e11786248231fbf", SYSLOG_IDENTIFIER: "d" }, event: "started", level: "info", unit: "d" },
  { name: "a priority of error", fields: { message: "x", PRIORITY: "3", _SYSTEMD_USER_UNIT: "e.service" }, event: "log", level: "error", unit: "e.service" },
];
