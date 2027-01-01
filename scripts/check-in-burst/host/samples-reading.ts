/**
 * What the samples and the watcher's lines of a check-in burst (HEY-660) say of one burst. PURE but for the files it is handed the text of.
 */
import type { BusyStretch, Seen } from "./analyse.types.ts";
import type { Span } from "./parts.types.ts";
import type { Sample } from "./sampling.types.ts";

const HELD = /^(?<seconds>[0-9.]+) .*the board thread was held (?<ms>[0-9]+) ms \(cpu (?<cpu>[0-9]+) ms\), in (?<running>.*?)(?: level=[a-z]+)?$/;
const MS_PER_SECOND = 1000;
/** The board works its figures out once a second and the next sample carries them, so a hold is counted in samples this long after it. */
const LAG_MS = 3000;

/** The holds the watcher named in `text`, journal lines with their time in seconds. A line is written as its hold ends. */
export function holdsIn(text: string): BusyStretch[] {
  return text.split("\n").flatMap((line) => holdOf(line));
}

function holdOf(line: string): BusyStretch[] {
  const said = HELD.exec(line)?.groups;
  if (said === undefined) return [];
  const to = Math.round(Number(said.seconds) * MS_PER_SECOND);
  const ms = Number(said.ms);
  return [{ thread: "main", from: to - ms, to, ms, running: `${said.running} (cpu ${said.cpu} ms)` }];
}

/** What the `samples` say of the burst that ran over `span`: none when there are no samples, or nothing placed the burst. */
export function seenIn(samples: readonly Sample[], span: Span | null): Seen {
  const during = span === null ? [] : samples.filter(({ at }) => at >= span.from && at <= span.to + LAG_MS);
  const minutes = span === null ? [] : samples.flatMap(({ board }) => (board !== null && board.at > span.from && board.at - board.windowMs < span.to ? [board.maxMs] : []));
  return { isSampled: during.length > 0, loopMaxMs: most(minutes), snapshotAgeMs: most(during.map(({ snapshotAgeMs }) => snapshotAgeMs)), diskFullPct: most(during.map(({ diskFullPct }) => diskFullPct ?? 0)), newHolds: newHoldsIn(samples, during) };
}

const most = (values: readonly number[]): number | null => (values.length === 0 ? null : Math.round(Math.max(...values)));

/** How many more holds the board counted at the end of the samples `during` a burst than before it, among all `samples`. PURE. */
function newHoldsIn(samples: readonly Sample[], during: readonly Sample[]): number {
  if (during.length === 0) return 0;
  const before = samples.findLast(({ at }) => at < during[0].at) ?? during[0];
  return Math.max(0, (during.at(-1)?.holds?.lastHour ?? 0) - (before.holds?.lastHour ?? 0));
}
