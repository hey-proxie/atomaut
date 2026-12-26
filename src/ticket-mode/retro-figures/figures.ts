/** The answer of `retro`: the figures of a period beside those of the period before, each with the runs behind it (HEY-440). PURE. */
import { FIGURES, samplesOf } from "./samples.ts";
import { marksOf, TEST_NOT_READ } from "./marks.ts";
import type { Duration, IsCovered, Mark, RetroAnswer, Sample, Sources, Tally, TallySection, Window, Windows } from "./figures.types.ts";

/** The source whose records a section's counts come from. A warning's is that of its name. */
const SOURCE_OF: Readonly<Record<TallySection, string>> = { "sent-back": "sendBacks", reason: "sendBacks", held: "sendBacks", queue: "pulls", test: "pulls", warning: "record", file: "waitDays" };

const SOURCE_WORDS: Readonly<Record<string, string>> = { record: "queued, planning, job and ticket waits, disk searches, held prompts and stopped commands", outcomes: "building", sendBacks: "send-backs", waitDays: "waits on files", stalls: "stalls" };

/**
 * The answer for `window` from `sources`, the period before being as long and ending where `window` begins.
 */
export function retroAnswer(sources: Sources, window: Window): RetroAnswer {
  const windows = { window, before: { since: window.since - (window.until - window.since), until: window.since } };
  const coverage = coverageOf(sources, window);
  const isCovered: IsCovered = (source) => (coverage[source] ?? Infinity) <= windows.before.since;
  const samples = samplesOf(sources);
  return {
    since: window.since, until: window.until, previousSince: windows.before.since,
    time: timeOf(samples, windows, isCovered), inTwoRepositories: inTwoRepositories(samples, window), tallies: talliesOf(marksOf(sources), windows, isCovered),
    isWhole: sources.notRead.length === 0, notes: [...sources.notRead, ...coverageNotes(coverage, windows), "Pull request figures are of merged pull requests; removals of open ones are only the last of those approved and not queued"],
  };
}

/**
 * The day from which each source of `sources` holds records, or null when it was not read or has none; the code host's is `window`'s start unless the period before was read. PURE.
 */
export function coverageOf(sources: Sources, window: Window): Readonly<Record<string, number | null>> {
  const { record, waitDays } = sources;
  return {
    record: record?.begun ?? null,
    outcomes: earliestOf(sources.outcomes?.map(({ at }) => at)),
    sendBacks: earliestOf(sendBackTimes(sources)),
    waitDays: waitDays === null ? null : Date.parse(waitDays.since),
    stalls: earliestOf(sources.stalls?.map(({ since }) => since)),
    pulls: sources.pullsBeforeRead ? -Infinity : window.since,
  };
}

/** The times `sendBacks` is known to have covered: those of its records, and the start of the `record` of runs once it was read. PURE. */
function sendBackTimes({ sendBacks, record }: Sources): number[] {
  if (sendBacks === null) return [];
  const begun = record?.begun;
  return [...sendBacks.map(({ at }) => at), ...(typeof begun === "number" ? [begun] : [])];
}

const earliestOf = (times: readonly number[] = []): number | null => (times.length === 0 ? null : Math.min(...times));

const isWithin = (at: number, { since, until }: Window): boolean => at >= since && at < until;

/** The figures of each repository of `samples` in the period of `windows`, beside the one before where `isCovered`. PURE. */
function timeOf(samples: readonly Sample[], windows: Windows, isCovered: IsCovered): RetroAnswer["time"] {
  const inEither = Map.groupBy(samples.filter(({ at }) => isWithin(at, windows.window) || isWithin(at, windows.before)), ({ repository }) => repository);
  const named = inEither.keys().toArray().toSorted((one, two) => one.localeCompare(two));
  return named.flatMap((repository) => {
    const figures = figuresOf(inEither.get(repository)!, windows, isCovered);
    return figures.length === 0 ? [] : { repository, figures };
  });
}

/** Each figure that `own`, the samples of one repository, has in the period of `windows`, beside the one before where `isCovered`. PURE. */
function figuresOf(own: readonly Sample[], windows: Windows, isCovered: IsCovered): Duration[] {
  return FIGURES.flatMap(({ name, source }): Duration[] => {
    const all = own.filter(({ figure }) => figure === name);
    const now = all.filter(({ at }) => isWithin(at, windows.window));
    if (now.length === 0) return [];
    const runs = [...new Set(now.filter(({ ms }) => ms !== null).map(({ run }) => run))];
    const before = isCovered(source) ? measureOf(all.filter(({ at }) => isWithin(at, windows.before))) : null;
    return [{ name, ...measureOf(now), leftOut: now.filter(({ ms }) => ms === null).length, runs, before }];
  });
}

function measureOf(samples: readonly Sample[]): Pick<Duration, "median" | "p9" | "count"> {
  const sorted = samples.flatMap(({ ms }) => (ms === null ? [] : [ms])).toSorted((one, two) => one - two);
  return { median: quantile(sorted, 0.5), p9: quantile(sorted, 0.9), count: sorted.length };
}

/** The value a `share` of `sorted` is at or under, between the two nearest where it falls between them; null for none. PURE. */
export function quantile(sorted: readonly number[], share: number): number | null {
  if (sorted.length === 0) return null;
  const at = (sorted.length - 1) * share;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
}

/** Runs of `samples` with a stretch in two repositories or more in `window`. */
function inTwoRepositories(samples: readonly Sample[], window: Window): number {
  const perRun = Map.groupBy(samples.filter(({ at, run }) => isWithin(at, window) && !run.includes("#")), ({ run }) => run);
  return perRun.values().filter((own) => new Set(own.map(({ repository }) => repository)).size > 1).toArray().length;
}

/** The counts of `marks` in the period of `windows`, beside those before where `isCovered`, the largest first. PURE. */
function talliesOf(marks: readonly Mark[], windows: Windows, isCovered: IsCovered): Tally[] {
  const groups = Map.groupBy(marks, ({ section, name }) => `${section}
${name}`);
  const tallies = groups.values().toArray().flatMap((all) => tallyOf(all, windows, isCovered));
  return tallies.toSorted((one, two) => (two.hours ?? two.count) - (one.hours ?? one.count) || one.name.localeCompare(two.name));
}

/** The count of `all`, the marks of one name, or nothing when it has none in the period of `windows`; the one before is given where `isCovered`. */
function tallyOf(all: readonly Mark[], windows: Windows, isCovered: IsCovered): Tally[] {
  const { section, name } = all[0];
  const now = all.filter(({ at }) => isWithin(at, windows.window));
  if (now.length === 0 || isNamedOnce(all[0], now.length)) return [];
  const hours = section === "file" ? { hours: totalOf(now, section) } : {};
  const source = section === "warning" && name === "stall" ? "stalls" : SOURCE_OF[section];
  const before = isCovered(source) ? totalOf(all.filter(({ at }) => isWithin(at, windows.before)), section) : null;
  return [{ section, name, count: now.length, ...hours, runs: [...new Set(now.map(({ run }) => run))], before }];
}

/** A test, by its `section` and `name`, is listed only when the `count` of removals naming it is two or more; those not read are listed however many. */
const isNamedOnce = ({ section, name }: Mark, count: number): boolean => section === "test" && name !== TEST_NOT_READ && count < 2;

const totalOf = (marks: readonly Mark[], section: TallySection): number => (section === "file" ? marks.reduce((sum, { hours = 0 }) => sum + hours, 0) : marks.length);

/** What the answer says of the sources whose `coverage` does not reach back over the period of `windows`, or over the one before. PURE. */
function coverageNotes(coverage: Readonly<Record<string, number | null>>, windows: Windows): string[] {
  return Object.entries(SOURCE_WORDS).map(([source, words]) => coverageNote(words, coverage[source], windows)).filter((note) => note !== null);
}

/** What the answer says of the source of `words`, which holds records `from` then, for `window` and the one `before` it; null when it covers both. PURE. */
function coverageNote(words: string, from: number | null, { window, before }: Windows): string | null {
  if (from === null) return `${words}: no records yet`;
  if (from <= before.since) return null;
  const begun = from > window.since ? `covers only from ${new Date(from).toISOString().slice(0, 10)}` : "is covered";
  return `${words}: ${begun}; no earlier period to compare`;
}
