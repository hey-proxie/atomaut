/**
 * What the store would make of a journal line, for a host that reads its own journal (HEY-321). These are the rules of the `shape` transform in `host/monitoring/vector/vector.yaml.in`, which runs VRL: a test
 * compares every expression and message id of the two, and both are tested on the same lines. PURE.
 * @module
 */
import { attempt } from "../../lib/attempt.ts";
import { isRecord } from "../../lib/values/is-record.ts";
import { CODE_KIND } from "../../ticket-mode/failure-alerts/errors.ts";
import { unitOf } from "../journal.ts";
import type { Level, MemoryKill, RuleLine, Shaped, TerminalEvent, WordsLine } from "./rules.types.ts";

export const EVENT_IDS: Readonly<Record<string, "failed" | "started" | "restart">> = {
  d9b373ed55a64feb8242e02dbe79a49c: "failed",
  "39f53479d3a045ac8e11786248231fbf": "started",
  "5eb03494b6584870a536b337290809b3": "restart",
};

/** The ids of systemd's lines that a unit is starting, has started or finished, is stopping, or has stopped. Each quotes the unit's description, which may say "failed". */
export const JOB_LINE_IDS: readonly string[] = ["7d4958e842da4a758f6c1cdc7b36dcc5", "39f53479d3a045ac8e11786248231fbf", "de5b426a63be47a7b6ac3eaac82e2f6f", "9d1aaa27d60140bd96365438aad20286"];

/** The expressions of the `shape` transform. */
export const SHAPE_RULES = {
  saysError: /(error|fail(ed|ure|s)?\b|exception|refused|denied|not found|cannot|could not|timed out|unreachable|in use)/i,
  quotedName: /(^|[^\w.@+~:/-])((~|\.\.?)?\/[\w.@+~-][\w./@+~-]*|[a-z][\w.]*\/[\w.]+(-[\w.]+)+[\w./-]*|[\w.@+-]+(\/[\w.@+-]+)*\/[\w.@+-]+\.[a-z]{1,4}\b)/g,
  accessLine: /^\S+ - - \[/,
  serverError: /(" |\] code )5\d\d\b/,
  innerSandbox: /apparmor="DENIED" .*(profile="unprivileged_userns" .*comm="(chrome|chrome-headless|chromium|chromium-browse|headless_shell|firefox|msedge)"|profile="unpriv_bwrap" .*comm="bwrap"|profile="locale" .*comm="locale" family="unix" .*peer="(unpriv_)?bwrap")/,
  keptReport: /^refused \d+ (path\(s\), each with its reason|(HELD |DIRTY )?worktree\(s\))/,
  pruneUnit: /-(tmp|worktree)-prune\.service$/,
  keptPath: /^  (\/|\.\.\.and \d)/,
  testUnit: /-frozen-pages-test-\d+/,
  runScope: /^agent-org-run-.*\.scope$/,
  breakCheckScope: /(^atomaut-break-check-.*|-cmd-\d+-break-check)\.scope$/,
  memoryKill: /^Memory cgroup out of memory: Killed process /,
  statedError: / level=error$/,
  statedWarn: / level=warn(ing)?$/,
  statedInfo: / level=info$/,
  dockerQuiet: /^time="[^"]*" level=(debug|info) /,
  dockerWarn: /^time="[^"]*" level=warning /,
  dockerError: /^time="[^"]*" level=(error|fatal|panic) /,
  containerLink: /^(Interface "(br-|veth)[0-9a-f]+" not found\.|ERROR:Failed to get interface "(br-|veth)[0-9a-f]+" status:)/,
  terminalEpisode: /"event":"machine\.local\.(failed|recovered)"/,
  vectorError: /^\S+Z +ERROR /,
  vectorWarn: /^\S+Z +WARN /,
  vectorQuiet: /^\S+Z +(INFO|DEBUG|TRACE) /,
  vectorLastCursor: /^\S+Z +ERROR .*: Invalid record from journald, discarding\. .* text=-- cursor: /,
  updateUnit: /-auto-update\.service$/,
  printedDiff: /^atomaut update:   \/\S+: [+-]( |$)/,
  instanceUnit: /-instance\.service$/,
  typedText: /^ticket:serve: (board|operator): \S+ pane \S+: typed (text|keys|choice) /,
  processFailed: /^ticket:serve: \S+: its process \S+: failed( |$)/,
  noSnapUpdates: /^\S+\.go:\d+: cannot refresh: snap has no updates available/,
  funnelHungUp: /^http: TLS handshake error from \[fd7a:115c:a1e0:[0-9a-f:]+\]:\d+: EOF$/,
  proxyVisitorLeft: /^http: proxy error: write tcp 127\.0\.0\.1:\d+->127\.0\.0\.1:\d+: use of closed network connection$/,
  proxyReaderLeft: /^http: proxy error: context canceled$/,
  pwshListenerEnded: /^\([^)]*\) \[NamedPipeIPC_ServerListenerError:[^\]]*\] .* Error Message: Operation canceled\.$/,
  pwshScriptText: /^\([^)]*\) \[ScriptBlock_Compile_Detail:[^\]]*\.Warning\] Creating Scriptblock text \(/,
  loginUnit: /^(session-\d+\.scope|ssh\.service)$/,
  noUtmpLogout: /^syslogin_perform_logout: logout\(\) returned an error$/,
  clientGone: /^Read error from remote host \S+ port \d+: (No route to host|Connection timed out)$/,
  ansibleInvoked: /^ansible-.*Invoked with/,
  cleanRecap: /^\S+ +: ok=\d+ +changed=\d+ +unreachable=0 +failed=0( |$)/,
  paneGone: /^herdr events: pane_not_found: pane \S+ not found$/,
} as const;

/** The expressions of the `memory_kills` transform (HEY-439): the line with which the kernel names the cgroup whose limit was reached, and that of a cgroup break-check held a faulty run in. */
export const KILL_RULES = {
  namesCgroup: /^oom-kill:constraint=CONSTRAINT_MEMCG,/,
  stoppedOnPurpose: /,oom_memcg=[^,]*\/(atomaut-break-check-[^\/,]*|[^\/,]*-cmd-\d+-break-check)\.scope,/,
} as const;

/** How long after the kernel names a cgroup its kill lines are still of that cgroup, as Vector's `memory_kill_episodes` waits. They follow at once, and the kernel leaves the naming line out when kills come fast, so it is short. */
export const KILL_WINDOW_MS = 1_000;

/** What the `line` of `unit` says of a kernel's kill for a cgroup's memory: that it names the cgroup, or that a process was killed. Null for any other line. PURE. */
export function memoryKillOf(unit: string, line: string): MemoryKill | null {
  if (unit !== "kernel") return null;
  if (KILL_RULES.namesCgroup.test(line)) return { kind: "named", isOnPurpose: KILL_RULES.stoppedOnPurpose.test(line) };
  return SHAPE_RULES.memoryKill.test(line) ? { kind: "killed" } : null;
}

/** The priority of a line that states none, and the worst one that is not by itself an error. */
const INFO_PRIORITY = 6;
const ERROR_PRIORITY = 3;

/** The unit, event and level of the journal `entry` whose message is `line`. */
export function shapeOf(entry: Record<string, unknown>, line: string): Shaped {
  const unit = unitOf(entry);
  if (isUnjudged(unit)) return { unit, event: "log", level: "info" };
  const messageId = String(entry.MESSAGE_ID);
  const event = EVENT_IDS[messageId] ?? "log";
  return { unit, event, level: levelOf({ unit, line, event, priority: priorityOf(entry.PRIORITY), isJobLine: JOB_LINE_IDS.includes(messageId) }) };
}

/** Whether nothing of `unit` is judged: tests make their units fail on purpose, a run's own programs are not the board's errors, and a faulty run that break-check stopped is its normal result (HEY-439). */
const isUnjudged = (unit: string): boolean => [SHAPE_RULES.testUnit, SHAPE_RULES.runScope, SHAPE_RULES.breakCheckScope].some((shape) => shape.test(unit));

/** The level of the `line` that `unit` wrote, with its `event` and `priority`, where `isJobLine` says it is systemd's own of a unit that starts or stops. The missing link of an ended container is info at any priority, and so are PowerShell's two lines of a test's `pwsh` ending (HEY-465). So is the kernel's line of a cgroup's memory kill: it names no cgroup, so it is judged with the line before it, which does ({@link memoryKillOf}). For every other line, a unit's failure and a priority of error are errors whatever the line says; else quoted text is info, then a stated level is believed, then a known line has its own, and only what is left is judged by its words. */
function levelOf({ unit, line, event, priority, isJobLine }: RuleLine): Level {
  if (isInfoAtAnyPriority(unit, line)) return "info";
  const isFailure = event === "failed" || priority <= ERROR_PRIORITY;
  const said = isJobLine || isQuoted(unit, line) ? "info" : (statedLevel(unit, line) ?? knownLevel(unit, line));
  if (said === null) return levelByWords({ unit, line, isFailure });
  return isFailure ? "error" : said;
}

/** Whether the `line` of `unit` is by itself no error, however urgent it is said to be. */
const isInfoAtAnyPriority = (unit: string, line: string): boolean =>
  (unit === "networkd-dispatcher.service" && SHAPE_RULES.containerLink.test(line)) || (unit === "kernel" && SHAPE_RULES.memoryKill.test(line)) || isPwshEnding(unit, line);

/** Whether the `line` of `unit` is one PowerShell writes to the host's journal when a `pwsh` ends. A line of a service's own PowerShell has that service as its unit, and is not one. */
const isPwshEnding = (unit: string, line: string): boolean => unit === "powershell" && [SHAPE_RULES.pwshListenerEnded, SHAPE_RULES.pwshScriptText].some((shape) => shape.test(line));

/** Whether the `line` of `unit` only quotes text: a line of a diff the updater printed, what the board typed into a terminal, or Ansible's record of a command it starts. It is read before a stated level, which the quoted text may hold. */
const isQuoted = (unit: string, line: string): boolean =>
  SHAPE_RULES.ansibleInvoked.test(line) || (SHAPE_RULES.updateUnit.test(unit) && SHAPE_RULES.printedDiff.test(line)) || (SHAPE_RULES.instanceUnit.test(unit) && SHAPE_RULES.typedText.test(line));

/** The level the `line` of `unit` states itself: at its end, in docker's own `level=` field, or after Vector's timestamp. Null for a line that states none. */
function statedLevel(unit: string, line: string): Level | null {
  if (SHAPE_RULES.statedError.test(line)) return "error";
  if (SHAPE_RULES.statedWarn.test(line)) return "warn";
  if (SHAPE_RULES.statedInfo.test(line)) return "info";
  if (unit === "docker.service") return levelOfShapes(line, { error: SHAPE_RULES.dockerError, warn: SHAPE_RULES.dockerWarn, info: SHAPE_RULES.dockerQuiet });
  if (unit === "monitoring-vector.service") return levelOfVector(line);
  return null;
}

/**
 * The level after Vector's timestamp in a `line` of its own, or null. As Vector stops, the `journalctl` it reads ends with its place in the journal, `-- cursor: ...`, which Vector reads as a record and
 * discards with an error: no record is lost, so that one is info.
 */
const levelOfVector = (line: string): Level | null =>
  SHAPE_RULES.vectorLastCursor.test(line) ? "info" : levelOfShapes(line, { error: SHAPE_RULES.vectorError, warn: SHAPE_RULES.vectorWarn, info: SHAPE_RULES.vectorQuiet });

/** The level whose shape in `shapes` the `line` matches, or null. */
const levelOfShapes = (line: string, shapes: Readonly<Record<Level, RegExp>>): Level | null => (["error", "warn", "info"] as const).find((level) => shapes[level].test(line)) ?? null;

/** The level of a `line` of `unit` that is known whatever it says: a ticket's process that failed, which the board tells the ticket's run; snapd with nothing to update; a tailnet peer, mostly Tailscale's own Funnel entry points, that hung up before its TLS handshake; Ansible's recap of a host with nothing unreachable and nothing failed; sshd's logout record at the end of a login on a host with no `/run/utmp`, which loses nothing and which a short login still files under `ssh.service`; sshd's read error for a client that is gone without closing its connection, as a laptop that sleeps is, but not for one that reset it (HEY-438); the terminal's refused subscription to a pane that closed just before it, which the terminal answers by listing the panes again (HEY-453); and what is info by being one event of a terminal's episode, judged as a pair, or a browser's refused sandbox. Null for any other line. */
function knownLevel(unit: string, line: string): Level | null {
  if (SHAPE_RULES.instanceUnit.test(unit) && SHAPE_RULES.processFailed.test(line)) return "warn";
  if (unit === "snapd.service" && SHAPE_RULES.noSnapUpdates.test(line)) return "info";
  if (unit === "tailscaled.service" && isVisitorGone(line)) return "info";
  if (SHAPE_RULES.cleanRecap.test(line) || isQuietLoginLine(unit, line)) return "info";
  return isKnownTerminalLine(unit, line) || isSandboxRefusal(unit, line) ? "info" : null;
}

/** The level of a `line` of `unit` that states none, where `isFailure` says systemd or its priority already calls it one. A branch or a path that the line quotes says nothing of it (HEY-454): a path from `/`, `~/` or `./`, a relative one that ends in a file's extension, or a lowercase `owner/words-with-hyphens`; `status=1/FAILURE` is none of these. A page server's access line is judged by its status alone: the path it asks for may say "error". */
function levelByWords({ unit, line, isFailure }: WordsLine): "info" | "error" {
  if (unit.startsWith("announcement-emulator-frozen-pages") && SHAPE_RULES.accessLine.test(line)) return SHAPE_RULES.serverError.test(line) ? "error" : "info";
  if (isNoFailure(unit, line)) return "info";
  return isFailure || SHAPE_RULES.saysError.test(line.replaceAll(SHAPE_RULES.quotedName, " ")) ? "error" : "info";
}

/** Whether the `line` of `unit` is the kernel refusing a sandbox Ubuntu does not give: to a test's headless browser, which goes on without one (HEY-364), or to a `bwrap` that a program inside a `bwrap` sandbox starts, whose rights Ubuntu's `unpriv_bwrap` profile takes away on purpose. */
const isSandboxRefusal = (unit: string, line: string): boolean => unit === "kernel" && SHAPE_RULES.innerSandbox.test(line);

/** The unit whose terminal writes a failed episode and its recovery as events, which are judged as a pair and not line by line (HEY-364). */
export const TERMINAL_UNIT = "atomaut-terminal.service";

/** The terminal event the `line` of `unit` writes, or null for any other line. PURE. */
export function terminalEventOf(unit: string, line: string): TerminalEvent | null {
  if (!isTerminalEpisode(unit, line)) return null;
  const read = attempt((): unknown => JSON.parse(line));
  if (!read.ok || !isRecord(read.value)) return null;
  const { event, episode_id: episode } = read.value;
  return { episode: String(episode), recovered: event === "machine.local.recovered" };
}

/** Whether the `line` of `unit` is what sshd says of a login that ended with nothing wrong on the host. */
const isQuietLoginLine = (unit: string, line: string): boolean => SHAPE_RULES.loginUnit.test(unit) && [SHAPE_RULES.noUtmpLogout, SHAPE_RULES.clientGone].some((shape) => shape.test(line));

/** Whether Tailscale's `line` says that whoever opened a page or a connection left before it was done. */
function isVisitorGone(line: string): boolean {
  return [SHAPE_RULES.funnelHungUp, SHAPE_RULES.proxyVisitorLeft, SHAPE_RULES.proxyReaderLeft].some((shape) => shape.test(line));
}

/** Whether the `line` of `unit` is one the terminal writes that is no error: an event of an episode, or a pane gone before its subscription. */
const isKnownTerminalLine = (unit: string, line: string): boolean => isTerminalEpisode(unit, line) || (unit === TERMINAL_UNIT && SHAPE_RULES.paneGone.test(line));

/** Whether the `line` of `unit` is one event of a terminal's episode. */
const isTerminalEpisode = (unit: string, line: string): boolean => unit === TERMINAL_UNIT && SHAPE_RULES.terminalEpisode.test(line);

/** Whether the `line` of `unit`, which may say "error" or "denied", is a known report of no failure. `who` is denied its own user database by its AppArmor profile, on every run, and still answers. */
function isNoFailure(unit: string, line: string): boolean {
  if (unit === "kernel" && line.includes('apparmor="DENIED"') && line.includes('profile="who"')) return true;
  return SHAPE_RULES.keptReport.test(line) || (SHAPE_RULES.pruneUnit.test(unit) && SHAPE_RULES.keptPath.test(line));
}

function priorityOf(written: unknown): number {
  const text = String(written);
  // eslint-disable-next-line unicorn/prefer-number-coercion -- parseInt reads the leading digits of any text and Number reads all of it or nothing, and this keeps the reading the rules were tested with
  const priority = Number.parseInt(text, 10);
  return Number.isNaN(priority) ? INFO_PRIORITY : priority;
}

/** The store's own expression for a line's code tail, in JavaScript's spelling of a named group. */
const CODE_TAIL = new RegExp((/extract_regexp "(.*)" from _msg/.exec(CODE_KIND)?.[1] ?? "").replace("(?P<", "(?<"));

/** What makes two lines of one error differ, each with what stands in its place, the longest shapes first. A hex id is four or more hex digits with a number among them, or eight or more of any. */
const VARYING: readonly (readonly [RegExp, string])[] = [
  [/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "<UUID>"],
  [/\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d([.,]\d+)?)?(Z|[+-]\d\d:?\d\d)?)?/g, "<TIME>"],
  [/\b\d\d:\d\d(:\d\d([.,]\d+)?)?\b/g, "<TIME>"],
  [/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<IP>"],
  [/(?<![\w:])(?=[0-9a-f:]*::|([0-9a-f]{1,4}:){7})[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,7}(?![\w:])/gi, "<IP>"],
  [/(?<![a-z0-9])(0x[0-9a-f]+|(?=[a-f]*\d)[0-9a-f]{4,}|[0-9a-f]{8,})(?![a-z0-9])/gi, "<N>"],
  [/\d+/g, "<N>"],
];

/** What an error `line` is counted under: `error=<code>` for one with a code tail, else its words without what varies. */
export function kindOf(line: string): string {
  const code = CODE_TAIL.exec(line)?.groups?.code;
  if (code !== undefined) return `error=${code}`;
  let text = line;
  for (const [shape, name] of VARYING) text = text.replace(shape, () => name);
  return text;
}
