// @ts-check
/**
 * module: the verdict of one hour on the event loop and the sidebar's page reads (HEY-42), from the minutes the instance wrote and the draws the pages reported. PURE over both and the clock.
 *
 * AN HOUR IS JUDGED ONLY WHEN A RUN WAS LIVE IN EVERY MINUTE OF IT. A minute with no line counts as one with no run live: an instance that was down measured nothing. Minutes are counted by the spacing of the
 * lines, never by how many fall inside sixty minutes of the clock, since the timer that writes them runs a little over a minute. So a gap outranks a fail: however slow its readings or page reads, an hour with one
 * judges neither half, since the check is about an hour with live runs, and an idle or restarting instance must not close it.
 *
 * TWO HALVES. The loop half is the board thread's rolling 1-hour p99 (A11-363's figure), the highest one recorded in the hour. The navigation half is each sidebar page's slowest read, by p99 over the hour. A read is
 * timed by its path, which many pages share, so a page's figure counts only once the page was opened in the hour, as its draw report says (HEY-30), and a read the shell does not make was timed for it. In a
 * judged hour a half that fails fails the check; a pass needs both.
 */
import { clock, counted, nearestRank } from "../../lib/reading-words.ts";
import type { LoopMinute } from "../instance-health/loop-minute.types.ts";
import type { StoredDraw } from "../page-reports/page-draws.types.ts";
import { PAGE_OWN_READS, SIDEBAR_PAGE_READS, type SidebarPage } from "./sidebar-reads.ts";

const MINUTE_MS = 60_000;
/** How many minutes make the hour. */
const HOUR_MINUTES = 60;
/** A minute is written this long after the one before at the latest; past it, the instance has written nothing for the minutes since. */
const OVERDUE_MS = 90_000;
/** The board's hour p99 passes under this. */
const LOOP_LIMIT_MS = 100;
/** A page's slowest read passes under this. */
const READ_LIMIT_MS = 200;

export type Result = "passed" | "failed" | "undecided";
/** What one half came to, and the words that say why: the reading it passed or failed on, or what it lacks. */
export type Half = Readonly<{ result: Result; words: string }>;
/** A page's slowest read in the hour, or null for a page that is unmeasured. */
export type PageReading = Readonly<{ page: SidebarPage; slowest: Readonly<{ path: string; p99Ms: number }> | null }>;
/** The verdict over the hour from `from` to `to`. `why` says what kept it from being decided, and is empty once it is. */
export type LoopHourVerdict = Readonly<{ result: Result; why: string; from: number; to: number; loop: Half; navigation: Half; pages: readonly PageReading[] }>;

/** What the verdict is worked out from: the instance's minutes and the pages' draw reports. */
export type LoopReadings = Readonly<{ minutes: readonly LoopMinute[]; draws: readonly StoredDraw[] }>;

/** The verdict over the hour that ends at `now`, from the instance's `minutes` and the pages' `draws`. PURE. */
export function loopHourVerdict({ minutes, draws }: LoopReadings, now: number): LoopHourVerdict {
  const hour = lastHourOf(minutes, now);
  const from = hour.to - HOUR_MINUTES * MINUTE_MS;
  const pages = pageReadings(hour, draws.filter(({ at }) => at > from && at <= hour.to));
  if (hour.gap > 0) return { ...gapVerdict(hour.gap), from, to: hour.to, pages };
  const loop = loopHalf(hour.minutes);
  const navigation = navigationHalf(pages);
  return { ...overallOf([loop, navigation]), from, to: hour.to, loop, navigation, pages };
}

/** What an hour with `gap` minutes with no run live comes to: neither half is decided. PURE. */
function gapVerdict(gap: number): Pick<LoopHourVerdict, "result" | "why" | "loop" | "navigation"> {
  const undecided: Half = { result: "undecided", words: `no live run for ${counted(gap, "minute")}` };
  return { result: "undecided", why: undecided.words, loop: undecided, navigation: undecided };
}

/** Each sidebar page's reading over `hour`: unmeasured unless one of the hour's `draws` is of it, whatever reads were timed. PURE. */
function pageReadings(hour: Hour, draws: readonly StoredDraw[]): PageReading[] {
  const opened = new Set<string>(draws.map(({ page }) => page));
  return (Object.keys(SIDEBAR_PAGE_READS) as SidebarPage[]).map((page) => (opened.has(page) ? readingOf(page, hour.minutes) : { page, slowest: null }));
}

/** The last hour of minutes: those that fall in it, when it ends, and how many of its minutes had no run live or no line at all. */
type Hour = Readonly<{ minutes: readonly LoopMinute[]; to: number; gap: number }>;

/** The hour of `minutes` that ends at the newest of them, while the instance is writing them; once a minute is overdue it ends at `now`, and the silence is part of the gap. PURE. */
function lastHourOf(minutes: readonly LoopMinute[], now: number): Hour {
  const newestFirst = minutes.filter(({ at }) => at <= now).sort((a, b) => b.at - a.at);
  const overdue = newestFirst.length === 0 ? HOUR_MINUTES : silentMinutes(now - newestFirst[0].at);
  const inHour = placedInHour(newestFirst, overdue);
  const live = inHour.filter((minute) => minute.live > 0).length;
  return { minutes: inHour, to: overdue === 0 ? newestFirst[0].at : now, gap: Math.max(0, HOUR_MINUTES - live) };
}

/**
 * Those of `newestFirst` that fall in the hour, the first of them `overdue` places back from its end. Each line is placed by its spacing from the one after it, so a line written late by a timer is not taken for a
 * missing minute. PURE.
 */
function placedInHour(newestFirst: readonly LoopMinute[], overdue: number): LoopMinute[] {
  let place = overdue;
  return newestFirst.filter(({ at }, index) => {
    if (index > 0) place += Math.max(1, minutesApart(newestFirst[index - 1].at, at));
    return place < HOUR_MINUTES;
  });
}

/** How many minutes the instance has written nothing for, `age` ms after its newest one. PURE. */
const silentMinutes = (age: number): number => (age < OVERDUE_MS ? 0 : Math.floor(age / MINUTE_MS));

/** How many whole minutes, to the nearest, lie between `later` and `earlier`. PURE. */
const minutesApart = (later: number, earlier: number): number => Math.round((later - earlier) / MINUTE_MS);

/** The loop half over `minutes`, which hold at least one: undecided while any lacks the board's figure, else judged on the highest of them. PURE. */
function loopHalf(minutes: readonly LoopMinute[]): Half {
  const readings = minutes.flatMap(({ at, boardHourP99Ms }) => (typeof boardHourP99Ms === "number" ? [{ at, ms: boardHourP99Ms }] : []));
  const unrecorded = minutes.length - readings.length;
  if (unrecorded > 0) return { result: "undecided", words: `the board's hour figure was not recorded for ${counted(unrecorded, "minute")}` };
  const worst = readings.reduce((most, reading) => (reading.ms > most.ms ? reading : most));
  return { result: worst.ms < LOOP_LIMIT_MS ? "passed" : "failed", words: `highest 1-hour event-loop p99 ${duration(worst.ms)} at ${clock(worst.at)}` };
}

/** The `page`'s slowest read over `minutes`, those the request thread answered and those it forwarded alike; null when none of its reads, or none of its own ({@link timedItsOwn}), was timed. PURE. */
function readingOf(page: SidebarPage, minutes: readonly LoopMinute[]): PageReading {
  const reads = SIDEBAR_PAGE_READS[page].flatMap((path) => {
    const durations = minutes.flatMap((minute) => [...(minute.reads[path] ?? []), ...(minute.forwarded?.[path] ?? [])]);
    return durations.length === 0 ? [] : [{ path, p99Ms: nearestRank(durations, 0.99) }];
  });
  return { page, slowest: timedItsOwn(page, reads) ? (reads.sort((a, b) => b.p99Ms - a.p99Ms)[0] ?? null) : null };
}

/** Whether `reads` hold one that only a visit to `page` or its neighbours makes: the shell's reads alone say nothing of the page. True for a page that has no read of its own. PURE. */
function timedItsOwn(page: SidebarPage, reads: readonly Readonly<{ path: string }>[]): boolean {
  const own = PAGE_OWN_READS[page];
  return own.length === 0 || reads.some(({ path }) => own.includes(path));
}

/** The navigation half over `pages`: a slow page fails it, whatever else is unmeasured; else an unmeasured page leaves it undecided. PURE. */
function navigationHalf(pages: readonly PageReading[]): Half {
  const slow = pages.flatMap(({ page, slowest }) => (slowest !== null && slowest.p99Ms >= READ_LIMIT_MS ? [`${page} ${slowest.path} p99 ${duration(slowest.p99Ms)}`] : []));
  if (slow.length > 0) return { result: "failed", words: slow.join(", ") };
  const unmeasured = pages.filter(({ slowest }) => slowest === null).map(({ page }) => shortName(page));
  if (unmeasured.length > 0) return { result: "undecided", words: `unmeasured: ${unmeasured.join(", ")}` };
  return { result: "passed", words: `every page's slowest read p99 under ${duration(READ_LIMIT_MS)}` };
}

/** What `halves` come to together, and why when that is not decided. PURE. */
function overallOf(halves: readonly Half[]): Pick<LoopHourVerdict, "result" | "why"> {
  if (halves.some(({ result }) => result === "failed")) return { result: "failed", why: "" };
  const undecided = halves.filter(({ result }) => result === "undecided");
  return undecided.length === 0 ? { result: "passed", why: "" } : { result: "undecided", why: undecided.map(({ words }) => words).join("; ") };
}

/** A duration of `ms` as the evidence says it: milliseconds, or seconds from one second up. PURE. */
const duration = (ms: number): string => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** The name of `page`, without the word the three Settings pages share: the evidence has one line to hold them all. PURE. */
const shortName = (page: SidebarPage): string => page.replace("Settings, ", "");

/** The hour a verdict is over, `from` and `to`. PURE. */
const hourWords = ({ from, to }: LoopHourVerdict): string => `${clock(from)} to ${clock(to)}`;

const HALF_WORDS: Readonly<Record<Result, string>> = { passed: "passed", failed: "failed", undecided: "not decided" };

/** The half called `name` as a verdict says it: its `result` and `words`. PURE. */
const halfWords = (name: string, { result, words }: Half): string => `${name} ${HALF_WORDS[result]}: ${words}`;

/**
 * A decided `verdict` as the one line a check is closed with: the hour, the halves with a failed one first, so a line cut to its limit keeps what failed, and each page's slowest read p99. PURE.
 */
export function verdictEvidence(verdict: LoopHourVerdict): string {
  const halves = [{ name: "loop", half: verdict.loop }, { name: "navigation", half: verdict.navigation }];
  const failedFirst = halves.sort((a, b) => Number(b.half.result === "failed") - Number(a.half.result === "failed"));
  const pages = verdict.pages.map(({ page, slowest }) => `${shortName(page)} ${slowest === null ? "unmeasured" : slowest.p99Ms}`);
  return `${hourWords(verdict)}; ${failedFirst.map(({ name, half }) => halfWords(name, half)).join("; ")}; page p99 ms: ${pages.join(", ")}`;
}

/** A `verdict` in full, a line for each part of it, as `atomaut ticket:checks` prints it. PURE. */
export function verdictLines(verdict: LoopHourVerdict): string[] {
  const pages = verdict.pages.map(({ page, slowest }) => `  ${page}: ${slowest === null ? "unmeasured" : `${slowest.path} p99 ${duration(slowest.p99Ms)}`}`);
  return [
    `verdict: ${HALF_WORDS[verdict.result]}${verdict.why === "" ? "" : ` (${verdict.why})`}`,
    `hour: ${hourWords(verdict)}`,
    halfWords("loop half", verdict.loop),
    halfWords("navigation half", verdict.navigation),
    ...pages,
  ];
}
