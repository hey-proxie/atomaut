/**
 * The repeating log lines an open row already cites: the gate does not wake `orchestrator` for them again, and says so on the row at the counts that are doubled.
 */
import { REPEAT_TICKS, normaliseLine } from "../ticks/repeating-lines.ts";
import type { RepeatingGroup } from "../ticks/repeating-lines.types.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";
import { TRACKER } from "../ticket-port/github-adapter.ts";
import { repoNow } from "./reads/read-memo-and-exit.ts";

/**
 * agent-org#492 (Phase 1 of a11ign/a11ign#4505): A REPEATING LOG LINE THAT AN OPEN ROW ALREADY CITES DOES NOT WAKE `orchestrator` AGAIN.
 *
 * The detector (`repeating-lines.ts`) offers a line to `orchestrator` to fix, file `ready` or allowlist; once it is FILED, the same line kept waking
 * the seat each time its key window expired, with nothing left to decide. MEASURED 2026-10-10 on the trace store's `repeating-log-line` wakes of the 7
 * days before (the delivered order's first quoted line, normalised as below, against the bodies of the rows open at the wake): 10 of the 56 wakes whose
 * order could be read named a line a row open at that moment cited, 4 of them in this tracker and 6 in `a11ign/agent-org`'s.
 *
 * WHAT "CITES" MEANS: the first `CITE_PREFIX_CHARS` of the line, normalised by `normaliseLine` (numbers, shas and times are one line), occurs in the
 * row's normalised title and body. The prompt cuts a line at 300 characters and a row rarely quotes it whole, so a prefix is the match; a line whose
 * normalised prefix is under `CITE_MIN_CHARS` is never matched, because a short needle cites anything and the failure to avoid is a fault nobody is told
 * about. Every doubt is a wake, as today: an unreadable row, a closed one and a body that no longer carries the line are all "not cited".
 *
 * THE ROWS IN HAND ARE THE CANDIDATES AND THE PORT IS THE ASK. `openRows` were read this tick for the other causes (bodies included), so narrowing
 * costs no call; each candidate is then re-read through the ticket port (`readItem`, level-triggered: act only if it still holds) and a cite counts only
 * when THAT answer is open and still carries the line. One read per cited line per tick, at most `CITE_VERIFY_MAX` for a line. NO ROW IS ASKED PER OPEN
 * ROW: `readOpenItems` carries no body, and `readItem` for each of about 100 rows would be a call apiece on every tick a fault lasts. THE ROWS IN HAND
 * ARE THE PRIMARY'S AND EVERY SCOPE'S THAT DECLARES A TRACKER; `a11ign/agent-org` declares none here, so its rows (6 of the 10 above) are not seen
 * and that line still wakes the seat.
 *
 * THE ROW WRITE is one `postDecision` carrying the count, at the ticks where the run is 30, 60, 120, 240 ... long (`isCountMilestone`): the count moves
 * by one a tick, so the doubling is a schedule that needs no state file, and a day-long fault is five comments and not seven hundred.
 *
 * THE SWITCH: `A11IGN_REPEATING_LINE_SUPPRESSION=off` in the tick's environment restores every order, as `A11IGN_ORG_HEALTH_SUPPRESSION=off` does for its
 * detector. The one-line revert in code is the call site in `main`: `repeatingLinesTick({ settle: ... })` back to `repeatingLinesTick()`.
 */
export const REPEATING_LINE_SWITCH_ENV = "A11IGN_REPEATING_LINE_SUPPRESSION";

/** How much of a normalised line is the needle: 80 of the 300 the prompt quotes, which found the same ten wakes as the whole line over the measured week. */
export const CITE_PREFIX_CHARS = 80;

/** A needle shorter than this matches nothing (see above); `github-status: operational (call N ms).`, 39, is the shortest line the week cited. */
export const CITE_MIN_CHARS = 30;

/** The candidates one line may cost a read for: a line cited by four rows needs one that holds, not all four. */
export const CITE_VERIFY_MAX = 3;

/**
 * Where the count is written: a run whose length is the threshold times a power of two, so it is written once as it grows.
 *
 * @param count the number of ticks the run has lasted
 */
export const isCountMilestone = (count: number): boolean => count >= REPEAT_TICKS && Number.isInteger(Math.log2(count / REPEAT_TICKS));

/**
 * The text a line is searched for in, normalised the way the line is.
 *
 * @param item the row whose title and body are searched
 * @param item.title the row's title
 * @param item.body the row's body
 */
const citeText = (item: { title?: string; body?: string; }): string => normaliseLine(`${item.title ?? ""}\n${item.body ?? ""}`);

/**
 * The groups that STILL need `orchestrator`: those no open row cites. A cited group is said on stderr (`repeating-lines:` is the detector's own prefix, which it
 * does not count) and, at a milestone, written to the row. A port that cannot answer is "not cited", and a write that fails is said and the suppression
 * stands: the cite was verified, and a failed comment is not a reason to wake a seat for a line a row already holds.
 *
 * @param groups the repeating-line groups to settle, each naming the line it repeats
 * @param seams the rows to search, the port that re-reads them, and the switch, log and clock
 * @param seams.openRows the rows open this tick, whose titles and bodies are searched for the cited line
 * @param seams.portFor the ticket port of one tracker, by `owner/name`: the only way this function reaches a tracker
 * @param seams.env the environment the switch is read from
 * @param seams.log where a group the tick did not suppress is said
 * @param seams.now the clock the count comment's run id is stamped with
 */
export function settleCitedRepeatingLines(groups: RepeatingGroup[], { openRows, portFor, env = process.env, log = (line) => process.stderr.write(line), now = Date.now() }: {
  openRows: { number: number; title?: string; body?: string; repo?: string; }[]; portFor: (scope: string) => TicketPort;
  env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number;
}): RepeatingGroup[] {
  if (env[REPEATING_LINE_SWITCH_ENV] === "off") return groups;
  const searchable = openRows.map((row) => ({ row, text: citeText(row) }));
  return groups.filter((group) => !citedByAnOpenRow({ group, searchable, portFor, log, now }));
}

function citedByAnOpenRow({ group, searchable, portFor, log, now }: { group: RepeatingGroup; searchable: { row: { number: number; repo?: string; }; text: string; }[]; portFor: (scope: string) => TicketPort; log: (line: string) => void; now: number; }): boolean {
  const needle = citeNeedle(group.lines[0]);
  if (needle === null) return false;
  const candidates = searchable.filter(({ text }) => text.includes(needle)).map(({ row }) => row).sort((a, b) => a.number - b.number).slice(0, CITE_VERIFY_MAX);
  for (const row of candidates) {
    if (citesThisLine({ row, needle, group, portFor, log, now })) return true;
  }
  return false;
}

function citesThisLine({ row, needle, group, portFor, log, now }: { row: { number: number; repo?: string; }; needle: string; group: RepeatingGroup; portFor: (scope: string) => TicketPort; log: (line: string) => void; now: number; }): boolean {
  const ref = { tracker: TRACKER, scope: row.repo ?? repoNow(), id: row.number };
  const port = portFor(ref.scope);
  const item = port.readItem(ref);
  if (item === null || item.state === "done" || !citeText(item).includes(needle)) return false;
  const headline = group.lines[0];
  const wrote = isCountMilestone(group.count) ? writeCount({ group, headline, now, port, ref }) : "";
  log(`repeating-lines: ${group.count} ticks, cited by open row ${ref.scope}#${ref.id} -- no order${wrote}: ${headline.slice(0, 100)}\n`);
  return true;
}

function writeCount({ group, headline, now, port, ref }: { group: RepeatingGroup; headline: string; now: number; port: TicketPort; ref: { tracker: string; scope: string; id: number; }; }): string {
  const quoted = headline.slice(0, 300).replaceAll("```", "'''");
  const text = `**work-gate, repeating-log-line:** a line this row cites has repeated ${group.atLeast ? "at least " : ""}${group.count} consecutive ticks, first seen ${group.since}:\n\n\`\`\`\n` + quoted + '\n```\n\nBecause this row is open and cites it, the gate does not wake `orchestrator` for it again (agent-org#492). This is the count at this tick; the next comment is at twice it. If the fault is fixed the line stops repeating; if this row closes first, the line is offered again.';
  try {
    port.postDecision(ref, { role: "work-gate", runId: `tick-${now}`, kind: "repeating-line-count", text });
    return ", count written to the row";
  } catch (error) {
    return `, COULD NOT WRITE THE COUNT (${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 120)})`;
  }
}

/**
 * The needle a headline is searched for by, or `null` when it is too short to cite anything.
 *
 * @param headline the first line of the repeating group
 */
export function citeNeedle(headline: string): string | null {
  const needle = normaliseLine(headline).trim().slice(0, CITE_PREFIX_CHARS).trim();
  return needle.length >= CITE_MIN_CHARS ? needle : null;
}
