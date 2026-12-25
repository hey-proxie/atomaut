// @ts-check
/**
 * A leaf with relative imports only: `work-gate.ts` imports this and runs before any `pnpm install` or build. `claim-labels.ts` imports nothing, so reading `READY_LABEL` from it keeps this file a leaf and the label is read from where it is declared.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { READY_LABEL } from "../claims/claim-labels.ts";
import { attempt } from "../lib/attempt.ts";

/**
 * How many consecutive ticks make a repetition, about an hour at the 2.1-minute tick. Runs of 10 to 19 ticks are the org's weather, such as a rate limit or a reviewer busy for twenty minutes. From 20 up the lines are faults or expected states that last an hour or more, and every fault measured ran for hours or days, so an hour's delay costs nothing the line did not already cost.
 */
export const REPEAT_TICKS = 30;

/** How far back the journal is read. 24 h is about 680 ticks, so a run is counted to 680 and reported as "at least" past it. */
export const JOURNAL_SINCE = "-24h";

/** The declared allowlist: ONE file, each entry carrying the reason the line is expected. */
export const ALLOWLIST_FILE = new URL("../repeating-lines.allowlist.json", import.meta.url);

const MINUTES_PER_TICK = 2.1;
const MINUTES_PER_HOUR = 60;

/** How many repetition groups one tick may offer -- a cap on the report, `MAX_ROW_ORDERS_PER_TICK`'s argument. */
export const MAX_GROUPS_PER_TICK = 5;

/** How many lines of one group the prompt quotes: a stack trace is thirty lines and the first six name the fault. */
const MAX_LINES_QUOTED = 6;

/**
 * The prefix this module writes on stderr. A line the detector writes every tick would repeat for as long as a fault lasts and be offered as a fault itself, so the code drops this prefix rather than an allowlist entry.
 */
const SELF = "repeating-lines:";

const TICK_START = /^Starting a11ign-work-tick\.service/;
const TICK_END = /^(Finished|Failed with result .*) a11ign-work-tick\.service|^a11ign-work-tick\.service: Failed/;

/**
 * `lines` are the newest copies, raw, in the order the tick wrote them; `count` is the consecutive-tick run ending at the newest complete tick; `since` is when the run's first tick began; `atLeast` says the run reaches the edge of the window.
 */
export type RepeatingGroup = { lines: string[], count: number, since: string, atLeast: boolean };

/**
 * The minutes a run of ticks spans at the measured 2.1-minute tick, in hours once it passes two.
 * @param ticks the number of consecutive ticks
 */
const spanOf = (ticks: number) => {
  const minutes = Math.round(ticks * MINUTES_PER_TICK);
  return minutes >= MINUTES_PER_HOUR * 2 ? `${Math.round(minutes / MINUTES_PER_HOUR)} hours` : `${minutes} minutes`;
};

const headline = (g: RepeatingGroup) => g.lines[0];

/**
 * A short hash of the headline's normalised text: the ledger's key must not carry the line itself.
 * @param line the group's headline, as the tick wrote it
 */
const lineId = (line: string) => createHash("sha1").update(normaliseLine(line)).digest("hex").slice(0, 10);

/**
 * One line with what varies between two copies of the SAME line replaced: ISO timestamps, then hex ids (a commit sha, a
 * handoff id -- seven or more hex digits with at least one digit, so an English word is not touched), then every digit
 * run. `#2623` and `#2624`, `worker-2623` and `worker-2624`, and the same sha in different words are one line.
 * @param line the raw journal message
 */
export function normaliseLine(line: string) {
  return line
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)?/g, "T")
    .replaceAll(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/g, "H")
    .replaceAll(/\d+/g, "N");
}

const journalctl = (arguments_: string[]) => execFileSync("journalctl", arguments_, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 10_000 });

/**
 * The detector's whole tick: read the journal, say on stderr what repeats, return the orders. Never throws, because a detector that can crash the gate stops every order behind it (`diskHeadroomTick`'s rule). A journal that cannot be read is said, never reported as a clean bill: absence of a reading is not a reading of absence.
 *
 * The tick does not read its own stderr, so repeats are found by reading the journal. It runs in the gate rather than a cron, which is where the org's routing rules put a question like this.
 *
 * @param io the journal reader, the allowlist, the threshold, the log and the settle seam, all optional
 * @param io.run the function that reads the journal, journalctl by default
 * @param io.allow the allowlist, or a function that loads it, loadAllowlist by default
 * @param io.minTicks how many consecutive ticks make a repetition
 * @param io.log where each report line is written, stderr by default
 * @param io.settle the function handed every group that repeats, returning the ones that still need a session
 */
export function repeatingLinesTick({ run = journalctl, allow = loadAllowlist, minTicks = REPEAT_TICKS,
  log = (line) => process.stderr.write(line), settle }: {
        run?: (arguments_: string[]) => string; allow?: ReturnType<typeof loadAllowlist> | (() => ReturnType<typeof loadAllowlist>);
        minTicks?: number; log?: (line: string) => void; settle?: (groups: RepeatingGroup[]) => RepeatingGroup[];
    } = {}) {
  try {
    return ordersFromJournal({ run, allow, minTicks, log, settle });
  } catch (error) {
    log(`${SELF} could not run (${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 160)}) -- no order this tick.\n`);
    return [];
  }
}

/**
 * Reads the journal through the seams and returns the orders for what repeats, logging each group.
 * @param seams the journal reader, the allowlist, the threshold, the log and the settle seam
 * @param seams.run the function that reads the journal
 * @param seams.allow the allowlist, or a function that loads it
 * @param seams.minTicks how many consecutive ticks make a repetition
 * @param seams.log where each report line is written
 * @param seams.settle the function handed every group that repeats
 */
function ordersFromJournal({ run, allow, minTicks, log, settle }: { run: (arguments_: string[]) => string; allow: ReturnType<typeof loadAllowlist> | (() => ReturnType<typeof loadAllowlist>); minTicks: number; log: (line: string) => void; settle: ((groups: RepeatingGroup[]) => RepeatingGroup[]) | undefined; }) {
  const ticks = parseTicks(run(["--user", "-u", "a11ign-work-tick", "--since", JOURNAL_SINCE, "-o", "short-iso"]));
  const groups = repeatingLines({ ticks, minTicks, allow: typeof allow === "function" ? allow() : allow });
  for (const g of groups) {
    log(`${SELF} ${g.atLeast ? ">=" : ""}${g.count} ticks since ${g.since}: ${headline(g).slice(0, 160)}\n`);
  }
  const open = settledGroups({ settle, groups, log });
  return repeatingLineOrders(open);
}

/**
 * Hands `settle` every group that repeats and keeps the ones that still need a session: a line an open row already cites is answered there, and the caller says so. FAILED OPEN -- a `settle` that throws
 * offers every group, because a lookup that could not be made is not an answer, and the other failure (no order) is the silence this detector exists to end.
 * @param input the seam, the groups and the log, as the caller gave them
 * @param input.settle the caller's seam, when it gave one
 * @param input.groups every group that repeats
 * @param input.log where the failure is said
 */
function settledGroups({ settle, groups, log }: { settle: ((groups: RepeatingGroup[]) => RepeatingGroup[]) | undefined; groups: RepeatingGroup[]; log: (line: string) => void; }): RepeatingGroup[] {
  if (settle === undefined || groups.length === 0) return groups;
  const settled = attempt(() => settle(groups));
  if (settled.ok) return settled.value;
  log(`${SELF} could not look for rows citing these lines (${String((settled.error as any)?.message ?? settled.error).split("\n", 1)[0].slice(0, 160)}) -- every line is offered.\n`);
  return groups;
}

/**
 * One order per repetition group, to `orchestrator`, capped at `MAX_GROUPS_PER_TICK`.
 *
 * Keyed on the headline's normalised text alone, never on the count or the first-seen time: both move every tick, and a key that moved with them would re-ask every two minutes instead of once per judgment window. The prompt carries the other groups, because a session is delivered one order per tick (`alsoOwned`'s argument in `work-gate.ts`).
 *
 * @param groups the repetition groups, longest-running first
 */
export function repeatingLineOrders(groups: RepeatingGroup[]): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  return groups.slice(0, MAX_GROUPS_PER_TICK).map((group) => orderFor(group, groups));
}

/**
 * The order for one repetition group, with the other groups named in its prompt.
 * @param group the group the order is for
 * @param groups every group that repeats this tick
 */
function orderFor(group: RepeatingGroup, groups: RepeatingGroup[]) {
  const id = lineId(headline(group));
  const others = groups.filter((o) => o !== group).map((o) => `"${headline(o).slice(0, 100)}"`);
  return {
    session: "orchestrator",
    cause: "repeating-log-line",
    subject: "repeating-line",
    discriminator: id,
    prompt: promptFor(group, others),
    causeKey: `orchestrator/repeating-log-line/${id}`,
  };
}

/** The fixed part of a repetition prompt: what a repetition is, how to read it, and what to do. */
const FIX_INSTRUCTIONS = "A LINE THAT REPEATS ABOUT A FAULT IS A DEFECT (the chairman's standing Boy Scout rule, #2848): the tick is not a "
  + "reader of its own stderr, so nothing else would tell anyone, and the two `NOT RELEASED`/`UNDELIVERED` lines this "
  + "was built for were logged for days before a person saw them. Read it with `journalctl --user -u "
  + "a11ign-work-tick --since -3h -o cat | grep -F '<a distinctive fragment>'`.\n"
  + `FIX THE CAUSE, OR FILE IT \`${READY_LABEL}\` WITH AN OWNER IN THIS TURN. If it is an expected state, add it to `
  + "`packages/agent-org/src/repeating-lines.allowlist.json` with the reason it is expected, which stops this being asked "
  + "and is the only way it stops. Do not rewrite the line to make it stop matching: that hides the fault and keeps it.";

/**
 * The prompt for one repetition group: its run, the lines quoted, the fixed instructions, and the other groups.
 * @param group the group the prompt is for
 * @param others the other repeating headlines, already quoted
 */
function promptFor(group: RepeatingGroup, others: string[]): string {
  const quoted = group.lines.slice(0, MAX_LINES_QUOTED).map((line) => `  ${line.slice(0, 300)}`).join("\n");
  const more = group.lines.length > MAX_LINES_QUOTED ? `\n  ... and ${group.lines.length - MAX_LINES_QUOTED} more line(s) of the same fault` : "";
  return `A LOG LINE HAS REPEATED ${group.atLeast ? "AT LEAST " : ""}${group.count} CONSECUTIVE TICKS (about ${spanOf(group.count)}), `
    + `first seen ${group.since}${group.atLeast ? " or earlier (the read covers the last 24 hours only)" : ""}:\n${quoted}${more}\n`
    + FIX_INSTRUCTIONS
    + (others.length > 0 ? `\nALSO REPEATING (${others.length}): ${others.join("; ")}.` : "");
}

/**
 * The lines present in the newest `minTicks` or more consecutive complete ticks, grouped by the tick the run began on.
 *
 * Grouped, because one fault writes many lines (a thrown error is thirty `at ...` frames, all starting and running together) and a session gets one order per tick anyway. A group's headline is its first line.
 *
 * @param input the ticks read, the threshold and the allowlist
 * @param input.ticks the complete ticks, oldest first
 * @param input.minTicks how many consecutive ticks make a repetition
 * @param input.allow the allowlist patterns; a matching line is never offered
 * @returns longest-running first
 */
export function repeatingLines({ ticks, minTicks = REPEAT_TICKS, allow = [] }: {
        ticks: { at: string; lines: Map<string, string>; }[]; minTicks?: number;
        allow?: { pattern: RegExp; reason: string; }[];
    }): RepeatingGroup[] {
  const newest = ticks.at(-1);
  if (!newest) return [];
  return groupsOfRuns(newest.lines, { ticks, minTicks, allow });
}

/**
 * Groups the newest tick's lines by the tick each one's run began on, keeping the runs of `minTicks` or more.
 * @param lines the newest tick's lines, normalised to raw
 * @param seams the ticks read, the threshold and the allowlist
 * @param seams.ticks the complete ticks, oldest first
 * @param seams.minTicks how many consecutive ticks make a repetition
 * @param seams.allow the allowlist patterns
 */
function groupsOfRuns(lines: Map<string, string>, { ticks, minTicks, allow }: { ticks: { at: string; lines: Map<string, string>; }[]; minTicks: number; allow: { pattern: RegExp; reason: string; }[]; }): RepeatingGroup[] {
  const byStart: Map<number, { lines: string[]; count: number; }> = new Map();
  for (const [line, raw] of lines) {
    const run = repeatingRunOf({ ticks, line, minTicks, allow });
    if (run) addToGroup({ byStart, start: run.start, count: run.count, raw });
  }
  return [...byStart].map(([start, { lines: grouped, count }]) =>
    ({ lines: grouped, count, since: ticks[start].at, atLeast: start === 0 }))
    .sort((a, b) => b.count - a.count);
}

/**
 * The run of ticks a line ends in, from the newest tick back, or `undefined` when the line is allowed or the run is too short.
 * @param input the ticks, the line, the threshold and the allowlist
 * @param input.ticks the complete ticks, oldest first
 * @param input.line the line's normalised text
 * @param input.minTicks how many consecutive ticks make a repetition
 * @param input.allow the allowlist patterns
 */
function repeatingRunOf({ ticks, line, minTicks, allow }: { ticks: { at: string; lines: Map<string, string>; }[]; line: string; minTicks: number; allow: { pattern: RegExp; reason: string; }[]; }): { start: number; count: number; } | undefined {
  if (allow.some((a) => a.pattern.test(line))) return undefined;
  let start = ticks.length - 1;
  while (start > 0 && ticks[start - 1].lines.has(line)) start -= 1;
  const count = ticks.length - start;
  return count < minTicks ? undefined : { start, count };
}

/**
 * Adds one raw line to the group of the run that began at `start`, starting the group when it is new.
 * @param input the groups by start, the run's start and length, and the raw line
 * @param input.byStart the groups, keyed by the tick their run began on
 * @param input.start the tick index the run began on
 * @param input.count the run's length in ticks
 * @param input.raw the raw line to add
 */
function addToGroup({ byStart, start, count, raw }: { byStart: Map<number, { lines: string[]; count: number; }>; start: number; count: number; raw: string; }): void {
  const group = byStart.get(start) ?? { lines: [], count };
  group.lines.push(raw);
  byStart.set(start, group);
}

/**
 * Reads and parses the allowlist file.
 * @param path the allowlist file, ALLOWLIST_FILE by default
 */
export function loadAllowlist(path: URL | string = ALLOWLIST_FILE) {
  return parseAllowlist(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * The allowlist, parsed. A line with no `reason` is refused: an exemption nobody explained is a silence, and the file
 * exists so each one can be argued with.
 * @param parsed the whole parsed JSON document
 */
export function parseAllowlist(parsed: unknown): { pattern: RegExp; reason: string; }[] {
  const entries = (parsed as any)?.allow;
  if (!Array.isArray(entries)) throw new TypeError("repeating-lines allowlist: `allow` must be an array");
  return entries.map((entry: any, entryIndex) => allowEntryOf(entry, entryIndex));
}

/**
 * One allowlist entry, parsed; throws when it has no `pattern` or no `reason`.
 * @param entry the entry as written in the file
 * @param entryIndex the entry's position in the file's `allow` array
 */
function allowEntryOf(entry: { pattern?: unknown; reason?: unknown; } | null | undefined, entryIndex: number): { pattern: RegExp; reason: string; } {
  if (typeof entry?.pattern !== "string" || entry.pattern === "") {
    throw new Error(`repeating-lines allowlist: entry ${entryIndex} has no \`pattern\``);
  }
  if (typeof entry?.reason !== "string" || entry.reason.trim() === "") {
    throw new Error(`repeating-lines allowlist: entry ${entryIndex} (${entry.pattern}) has no \`reason\` -- an exemption must say why`);
  }
  return { pattern: new RegExp(entry.pattern), reason: entry.reason };
}

/**
 * The complete ticks in a `journalctl -o short-iso` read, oldest first, each `{ at, lines: Map<normalised, raw> }`.
 *
 * Complete only. The gate runs inside the newest tick, whose journal lines are the ones written so far; counting it would break every run that includes a line written later in a tick (the `wake` half) by a tick that has not got there yet. The tick's start and end markers are dropped, so no allowlist entry is needed for them.
 * @param journal the text of a `journalctl -o short-iso` read
 */
export function parseTicks(journal: string): { at: string; lines: Map<string, string>; }[] {
  const ticks: { at: string; lines: Map<string, string>; done: boolean; }[] = [];
  for (const entry of journal.split("\n")) {
    const match = entry.match(/^(\S+) \S+ [^\s[]+(?:\[\d+\])?: (.*)$/);
    if (match) addJournalLine(ticks, match[1], match[2]);
  }
  return ticks.filter((t) => t.done).map(({ at, lines }) => ({ at, lines }));
}

/**
 * Applies one journal line to the ticks: a start opens a tick, an end completes the newest one, and any other line is kept in it.
 * @param ticks the ticks read so far, oldest first
 * @param at the journal line's timestamp
 * @param message the journal line's message
 */
function addJournalLine(ticks: { at: string; lines: Map<string, string>; done: boolean; }[], at: string, message: string): void {
  if (TICK_START.test(message)) {
    ticks.push({ at, lines: new Map(), done: false });
    return;
  }
  const current = ticks.at(-1);
  if (!current) return;
  if (TICK_END.test(message)) current.done = true;
  else if (!message.startsWith(SELF)) current.lines.set(normaliseLine(message), message);
}
