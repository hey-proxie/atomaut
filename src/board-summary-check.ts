#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check on the morning of an edition whether that day's hand-written board summary exists
/**
 * It generates no summary text, and must not: a sentence of summary written here would be the machine-written summary the board forbade, arriving through the warning instead of the document.
 * The evening run is retired on purpose: do not restore it without taking that back to the board. `board-summary-check-schedule.test.ts` pins the morning hours.
 */
import { existsSync, readFileSync, readdirSync} from "node:fs";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { REPO, ROOT, gh, git, REPORTED_KINDS } from "./board-data.ts";
import { rows } from "./plugins/rows.ts";
import { editionDay } from "./board-discussion.ts";

const ISSUE = "20";
const SUMMARY_WORDS = 120;
const REPORTED = "docs/board/reported";

/** Refused, but for a cause a person can act on tonight. */
const EXIT = { WILL_RENDER: 0, ACT_TONIGHT: 1, CANNOT_ASK: 2 };

type Verdict = { code: number; message: string; };
type RemoteSummary = { text: string | null; asked: boolean; why: string; };
type AbsenceNotice = { day: string; reminder: boolean; };

/**
 * Two `git fetch`es can straddle a push, so two reads of "origin/main" could compare a summary from one commit with a record from another. A failed fetch is remembered as a failure and never retried, since a retry that succeeded would leave one answer inconclusive and the other confident about the same instant.
 */
let fetchedOriginMain: { ok: true; } | { ok: false; why: string; } | undefined;

/**
 * The summary as `origin/main` has it, since the edition renders from that copy and not from the working tree.
 * @param day the edition's date
 */
const summaryOnOriginMain = (day: string): { text: string | null; asked: boolean; why: string; } => fileOnOriginMain(`docs/board/summaries/${day}.md`);

/**
 * One tracked file as `origin/main` has it, the only copy the 08:00 edition sees: `board-report.yml` checks out `main` on a runner, so a working tree or an unmerged branch does not exist for the edition.
 * It fetches first, because a remote-tracking ref is only as fresh as its last fetch. A failed fetch is INCONCLUSIVE rather than absent, since "I could not ask" and "it is not there" demand opposite responses.
 * The summary and the record share this one reader, so the same question is asked the same way.
 * Stderr is captured so a path the ref does not carry prints nothing, and the sandboxed git environment stops an inherited `GIT_DIR` from pointing at another repository. `git show` fails the same way for a missing path and a broken repository.
 * @param relPath the file's path in the repository
 */
function fileOnOriginMain(relPath: string): { text: string | null; asked: boolean; why: string; } {
  const ref = `origin/main:${relPath}`;
  const fetch = fetchOriginMain();
  if (!fetch.ok) return { text: null, asked: false, why: fetch.why };
  const text = readOriginMainRef(ref);
  if (text === null) return { text: null, asked: true, why: `no such path on origin/main (${ref})` };
  return { text, asked: true, why: "read from origin/main" };
}

function readOriginMainRef(ref: string): string | null {
  try {
    return showOnOriginMain(ref);
  } catch (error) {
    void error;
    return null;
  }
}

function showOnOriginMain(ref: string): string {
  return execFileSync("git", ["show", ref],
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });
}

function fetchOriginMain() {
  if (fetchedOriginMain === undefined) {
    try {
      git(["fetch", "origin", "main", "--quiet"]);
      fetchedOriginMain = { ok: true };
    } catch (error) {
      fetchedOriginMain = { ok: false, why: `could not fetch origin/main: ${String(error).slice(0, 120)}` };
    }
  }
  return fetchedOriginMain;
}

const wordsIn = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Identity field per array section, so a difference names an ENTRY a reader recognises. */
const ARRAY_IDENTITY = ({ gates: "command", achievements: "issue" } as Record<string, string>);

/**
 * Key order is not a value; this makes two spellings of one record compare equal.
 * @param value the value to compare
 */
const canonical = (value: unknown) => JSON.stringify(value, (_key, val) =>
  val && typeof val === "object" && !Array.isArray(val)
    ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, val[k]]))
    : val);


const MONTHS_IN_YEAR = 12;
const ANY_YEAR = 2000;
/**
 * The month names a summary writes ("on 13 September"), derived from the platform rather than retyped. Importing `board-document.ts`'s own `MONTHS` would pull that file's `gh` spawns into this one, and `board-document.ts` already imports this file.
 */
const MONTH_NAMES = Array.from({ length: MONTHS_IN_YEAR }, (_, month) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(Date.UTC(ANY_YEAR, month, 1)).toLowerCase());
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MINUTES_PER_DAY = HOURS_PER_DAY * MINUTES_PER_HOUR;
const MS_PER_MINUTE = 60_000;

/**
 * Pure: the writing time the summary CLAIMS, and how far it is from the moment given. It is exported so a test can drive it with fixtures, since the style test reads today's summary and returns early on most days.
 * The age is the minutes that passed: comparing `HH:MM` strings makes a summary written at 23:50 and read at 00:30 about 1,400 minutes old. A day named more than a day ahead of now is last year's, and a time stated later than now stays its distance ahead, never wrapped into yesterday.
 * The difference is in London wall-clock minutes, so across a clock change the age is one hour wrong either way.
 * @param text the summary's own text
 * @param now the render instant, or "HH:MM" in Europe/London
 * @returns null when no time is stated at all
 */
export function statedWritingTime(text: string, now: Date | string): { stated: string; driftMinutes: number; } | null {
  const match = /written at (\d{2}):(\d{2})(?: on (\d{1,2}) ([a-z]+))?/i.exec(text);
  if (!match) return null;
  const [, hh, mm, day, monthName] = match;
  const stated = `${hh}:${mm}`;
  const statedOfDay = Number(hh) * MINUTES_PER_HOUR + Number(mm);
  if (typeof now === "string") return driftFromClock(stated, statedOfDay, now);
  return driftFromInstant({ stated, statedOfDay, day, monthName, now });
}

function driftFromClock(stated: string, statedOfDay: number, now: string) {
  const [nowH, nowM] = now.split(":").map(Number);
  return { stated, driftMinutes: Math.abs((nowH * MINUTES_PER_HOUR + nowM) - statedOfDay) };
}

function driftFromInstant({ stated, statedOfDay, day, monthName, now }: {
  stated: string; statedOfDay: number; day: string; monthName: string; now: Date;
}) {
  const wall = londonWallMinutes(now);
  const month = monthName ? MONTH_NAMES.indexOf(monthName.toLowerCase()) : -1;
  if (month < 0) return { stated, driftMinutes: Math.abs((wall.minutes % MINUTES_PER_DAY) - statedOfDay) };
  const statedIn = (year: number) => Date.UTC(year, month, Number(day)) / MS_PER_MINUTE + statedOfDay;
  const statedAt = statedIn(wall.year) - wall.minutes > MINUTES_PER_DAY ? statedIn(wall.year - 1) : statedIn(wall.year);
  return { stated, driftMinutes: Math.abs(wall.minutes - statedAt) };
}

/**
 * An instant as LONDON wall-clock minutes since 1970-01-01 00:00 on that wall clock, with its London year. The
 * date is `editionDay`'s, the one definition of today; only the hour and minute are read here, from the same
 * instant, so there is one clock read however many fields come from it.
 * @param now the instant to convert
 */
function londonWallMinutes(now: Date): { year: number; minutes: number; } {
  const day = editionDay(now);
  const [hour, minute] = new Intl.DateTimeFormat("en-GB",
    { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
  const [year] = day.split("-").map(Number);
  return { year, minutes: Date.parse(`${day}T00:00:00Z`) / MS_PER_MINUTE + hour * MINUTES_PER_HOUR + minute };
}

/**
 * The morning check: is today's summary written, and is the record on `origin/main`? A refusal at 08:00 is a missing edition found by nobody, so this reports the gap to a person earlier, on the tracker the board reads.
 * The record is asked whatever the summary says, since they are independent facts about the same edition. The directory is read once into `files`, since `tsc` cannot narrow a repeated read past its null check. The worse exit code wins, and an inconclusive check outranks a finding, so an unchecked case never reads as clean.
 * `--reminder` (07:15) reports an absence and exits 0, since the summary is not late yet and a red mark every morning would be ignored. Without it (07:45) the absence is a refusal, because the 08:00 edition is fifteen minutes away and will refuse anyway.
 */
function main() {
  refuseUnknownFlags(["--post", "--issue", "--day", "--reminder"],
    { entry: import.meta.url, command: "pnpm run board:summary-check" });
  const argv = process.argv.slice(2);
  const day = flagValue(argv, "--day") ?? nextEditionDay();
  const verdict = summaryVerdictFor(day);
  const reported = reportedRecordVerdict();
  if (verdict.message) exitWithVerdicts(verdict, reported);
  printVerdict(reported);
  printMissingSummary(day);
  finishAbsence({ argv, day });
}

function flagValue(argv: string[], name: string): string | undefined {
  return argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");
}

function summaryVerdictFor(day: string): Verdict {
  const file = path.join(ROOT, "docs/board/summaries", `${day}.md`);
  const present = existsSync(file) && readFileSync(file, "utf8").trim().length > 0;
  const remote = summaryOnOriginMain(day);
  return summaryVerdict({ day, present, localText: present ? readFileSync(file, "utf8") : "", remote });
}

function reportedRecordVerdict(): Verdict {
  const localDir = path.join(ROOT, REPORTED);
  const localPaths = localReportedPaths(localDir);
  const remoteDir = dirOnOriginMain(REPORTED);
  return reportedVerdict({
    localText: localRecordText(localDir, localPaths),
    remote: { asked: remoteDir.asked, why: remoteDir.why, text: remoteRecordText(remoteDir.files) },
  });
}

function localReportedPaths(localDir: string): string[] {
  if (!existsSync(localDir)) return [];
  const kindPaths = REPORTED_KINDS.flatMap((kind) => (existsSync(path.join(localDir, kind))
    ? readdirSync(path.join(localDir, kind)).map((f) => `${REPORTED}/${kind}/${f}`) : []));
  return kindPaths.concat(existsSync(path.join(localDir, "meta.json")) ? [`${REPORTED}/meta.json`] : []);
}

function localRecordText(localDir: string, localPaths: string[]): string | null {
  return existsSync(localDir)
    ? JSON.stringify(assembleReported((rel) => readFileSync(path.join(ROOT, rel), "utf8"), localPaths))
    : null;
}

function remoteRecordText(files: Map<string, string> | null): string | null {
  return files === null ? null
    : JSON.stringify(assembleReported((rel) => files.get(rel) ?? null, [...files.keys()]));
}

function printVerdict(result: Verdict) {
  (result.code === EXIT.WILL_RENDER ? console.log : console.error)(result.message);
}

function exitWithVerdicts(verdict: Verdict, reported: Verdict) {
  printVerdict(verdict);
  printVerdict(reported);
  process.exit(Math.max(verdict.code, reported.code));
}

function printMissingSummary(day: string) {
  console.error(`NO SUMMARY FOR ${day}. The 08:00 edition will REFUSE and there will be no edition.\n`
    + `Write at most 120 words in docs/board/summaries/${day}.md, answering three things: are we on the `
    + "date, what changed since yesterday, what must the board decide today.\n"
    + "Do not restate a count the document computes -- it goes stale between writing this and rendering.");
}

function finishAbsence({ argv, day }: { argv: string[]; day: string; }) {
  const reminder = argv.includes("--reminder");
  const exitCode = reminder ? 0 : 1;
  if (!argv.includes("--post")) process.exit(exitCode);
  postAbsence({ day, issue: flagValue(argv, "--issue") ?? ISSUE, reminder });
  process.exit(exitCode);
}

/**
 * Post the "no summary" comment, once per DAY rather than once per run: a warning that repeats is a warning people filter.
 * The marker is read from the issue, not from either actor's memory, so when a second actor runs the check it finds the warning already posted. `run` is injected so a test can drive both orders.
 * @param given the day, the issue, whether this is the 07:15 reminder and the `gh` runner
 * @param given.day the edition's date
 * @param given.issue the issue the comment is posted on
 * @param given.reminder whether this is the 07:15 reminder, which words its deadline differently
 * @param given.run runs `gh` with the given arguments and returns its output
 * @returns whether a comment was written (false = already reported for this date)
 */
export function postAbsence({ day, issue, reminder, run = gh }: { day: string; issue: string; reminder: boolean; run?: (args: string[]) => string; }): boolean {
  const marker = noSummaryMarker(day);
  const existing = rows().commentBodiesOfIssue({ repo: REPO, number: issue, run });
  if (existing.some((body) => body.includes(marker))) {
    console.error("(already reported for this date; not commenting again)");
    return false;
  }
  rows().commentOnIssue({ repo: REPO, issue, run, body:
    absenceComment({ day, reminder }) });
  console.error(`reported on https://github.com/${REPO}/issues/${issue}`);
  return true;
}

function noSummaryMarker(day: string): string {
  return `no summary for ${day}`;
}

function absenceComment(notice: AbsenceNotice): string {
  return absenceCommentReason(notice) + absenceCommentRequest(notice);
}

function absenceCommentReason({ day, reminder }: AbsenceNotice): string {
  return `**There is ${noSummaryMarker(day)} (${day}), so today's 08:00 edition will refuse and no document will be `
    + "published.**\n\nThe summary is written by hand, by design: a summary a machine assembled from the "
    + "sections below it is what the board explicitly forbade, so there is no fallback and this warning "
    + `does not write one. It reports the absence ${reminder ? "forty-five minutes" : "fifteen minutes"} `
    + "before the edition renders, so a person can close it.\n\n";
}

function absenceCommentRequest({ day, reminder }: AbsenceNotice): string {
  return `Write at most 120 words in \`docs/board/summaries/${day}.md\`, answering: are we on the date, what `
    + "changed since yesterday, what must the board decide today. **Do not restate a count the document "
    + "computes** — it goes stale between writing the summary and rendering the edition, which happened "
    + `on the first day.\n\n*Posted automatically at ${reminder ? "07:15" : "07:45"} London by the summary `
    + "check. It generates no summary text.*";
}

/**
 * The edition checked is today's, because the check runs on the morning of the edition. A summary written the evening before is a forecast about a night that has not happened, and every overnight merge makes it staler.
 * @param now the instant to read the London date from
 */
function nextEditionDay(now = new Date()) {
  return editionDay(now);
}

/**
 * The record's verdict, pure, so the unpushed state can be reached without arranging an unpushed commit. It reports and does not block a render: an unpushed edit is a normal working state, and what must never happen is believing it is published.
 * A refusal that stops a render belongs in `board:document`, which is the thing that renders.
 * @param given what the record was read as, here and on `origin/main`
 * @param given.localText the record as the working tree has it, or null when absent
 * @param given.remote the record as `origin/main` has it
 * @param given.remote.text the record's text on `origin/main`, or null when absent
 * @param given.remote.asked whether `origin/main` could be asked at all
 * @param given.remote.why what the read said, for the message
 */
export function reportedVerdict({ localText, remote }: { localText: string | null; remote: { text: string | null; asked: boolean; why: string; }; }): { code: number; message: string; } {
  if (!remote.asked) return unaskedRecordVerdict(remote.why);
  if (remote.text === null) return notOnMainRecordVerdict();
  if (localText === null) return missingLocallyRecordVerdict();
  const differences = reportedDifferences(localText, remote.text);
  if (differences.length === 0) {
    return { code: EXIT.WILL_RENDER, message: `recorded figures: ${REPORTED} matches origin/main.` };
  }
  return differencesRecordVerdict(differences);
}

function unaskedRecordVerdict(why: string): Verdict {
  return { code: EXIT.CANNOT_ASK,
    message: `CANNOT SAY whether the recorded figures are published: ${why}.\n`
      + `This is INCONCLUSIVE, not clear -- ${REPORTED} carries every number the document quotes that `
      + "no gate can recompute, and a check that could not read origin/main has not checked any of "
      + "them." };
}

function notOnMainRecordVerdict(): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `${REPORTED} is NOT on origin/main at all, so every figure it carries is unpublished and `
      + "the edition will print `not reported` for each. Push it." };
}

function missingLocallyRecordVerdict(): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `${REPORTED} is on origin/main and absent from your working tree. The edition will render `
      + `from origin/main regardless; if you meant to delete it, that deletion is not pushed.` };
}

function differencesRecordVerdict(differences: string[]): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `${REPORTED} in your working tree is NOT what the 08:00 edition will read:\n`
      + differences.map((d) => `  ${d}`).join("\n")
      + "\nThe edition renders from origin/main. See what will actually publish with:\n"
      + `  git show origin/main:${REPORTED}\n`
      + "If your edit is the one that should ship, push it. If it is not, this is only a note." };
}

/**
 * Names the entries that differ, not a bare "the file differs", so a reader sees in one line whether it matters.
 * Entries are keyed on each section's identity field, not on array position: inserting one entry would otherwise re-label every entry after it. An item with no identity field is keyed by its content, so it reads as added or removed.
 * Compared canonically, since key order and indentation are not values. An unreadable side is its own answer, because diffing against a parse failure would report every entry as differing.
 * @param localText the record in the working tree
 * @param remoteText the record on `origin/main`
 */
export function reportedDifferences(localText: string, remoteText: string): string[] {
  const parsed = [["your tree", localText], ["origin/main", remoteText]].map(([where, text]) => {
    try {
      return { where, value: JSON.parse(text) };
    } catch (error) {
      return { where, value: null, broken: `${where}: ${REPORTED} is not valid JSON (${String(error).slice(0, 80)})` };
    }
  });
  const broken = parsed.filter((p) => p.broken).map((p) => (p.broken as string));
  if (broken.length > 0) return broken;
  return sectionDifferences(parsed[0].value, parsed[1].value);
}

function sectionDifferences(local: Record<string, unknown> | null, remote: Record<string, unknown> | null) {
  const out: string[] = [];
  for (const key of [...new Set([...Object.keys(local ?? {}), ...Object.keys(remote ?? {})])]) {
    out.push(...keyDifferences(key, local?.[key], remote?.[key]));
  }
  return out;
}

function keyDifferences(key: string, mine: unknown, theirs: unknown): string[] {
  if (Array.isArray(mine) && Array.isArray(theirs)) return arrayDifferences(key, mine, theirs);
  if (mine === undefined) return [`${key} — on origin/main, NOT in your tree`];
  if (theirs === undefined) return [`${key} — in your tree, NOT on origin/main`];
  if (canonical(mine) !== canonical(theirs)) return [`${key} — differs`];
  return [];
}

function arrayDifferences(section: string, localItems: unknown[], remoteItems: unknown[]) {
  const mine = indexEntries(section, localItems);
  const theirs = indexEntries(section, remoteItems);
  const out: string[] = [];
  for (const [id, item] of mine) {
    if (!theirs.has(id)) out.push(`${section}[${id}] — in your tree, NOT on origin/main`);
    else if (canonical(theirs.get(id)) !== canonical(item)) out.push(`${section}[${id}] — differs`);
  }
  out.push(...entriesOnlyOnOrigin(section, mine, theirs));
  return out;
}

function entriesOnlyOnOrigin(section: string, mine: Map<string, unknown>, theirs: Map<string, unknown>): string[] {
  const out: string[] = [];
  for (const id of theirs.keys()) {
    if (!mine.has(id)) out.push(`${section}[${id}] — on origin/main, NOT in your tree`);
  }
  return out;
}

function indexEntries(section: string, items: unknown[]): Map<string, unknown> {
  const key = ARRAY_IDENTITY[section];
  const named = (item: unknown) => {
    const hasKey = key && item && typeof item === "object" && (item as any)[key] !== undefined;
    return hasKey ? String((item as any)[key]) : canonical(item);
  };
  return new Map(items.map((item) => [named(item), item]));
}

/**
 * The verdict, pure, so the states can be exercised without a network, a clock or a checkout: everything decided here is a function of what `summaryOnOriginMain` and `main` found.
 * The length is checked here too, not only at render time: the render-time gate reads today's summary, so an over-length one written the evening before sits unnoticed until the morning. It is counted on the remote text, since an unpushed trim changes nothing.
 * Both files can exist and be non-empty, so only a comparison tells a pushed summary from a corrected one that was never pushed.
 * A summary present locally but not on `origin/main` has its own refusal, because the remedy is a push. It has no `--post` branch, since the scheduled runner checks out `main` and cannot reach this state.
 * @param given the edition's date, and what was read locally and on `origin/main`
 * @param given.day the edition's date
 * @param given.present whether the summary exists in the working tree
 * @param given.localText the summary in the working tree
 * @param given.remote the summary as `origin/main` has it
 * @param given.remote.text the summary's text on `origin/main`, or null when absent
 * @param given.remote.asked whether `origin/main` could be asked at all
 * @param given.remote.why what the read said, for the message
 */
export function summaryVerdict({ day, present, localText, remote }: {
        day: string; present: boolean; localText: string;
        remote: { text: string | null; asked: boolean; why: string; };
    }): { code: number; message: string; } {
  if (!remote.asked) return unaskedSummaryVerdict(day, remote.why);
  const onMain = remote.text !== null && remote.text.trim().length > 0;
  if (onMain) return summaryOnMainVerdict({ day, present, localText, remote });
  if (present) return unpushedSummaryVerdict(day, localText);
  return { code: EXIT.ACT_TONIGHT, message: "" };
}

function unaskedSummaryVerdict(day: string, why: string): Verdict {
  return { code: EXIT.CANNOT_ASK,
    message: `CANNOT SAY whether the ${day} edition will render: ${why}.\n`
      + "This is INCONCLUSIVE, not clear. The 08:00 job renders from `origin/main`, so a check that "
      + "could not read origin/main has not checked anything -- and reporting that as fine is how "
      + "'verified' comes to mean 'unexamined'. Re-run with a network, or read it by hand:\n"
      + `  git fetch origin main && git show origin/main:docs/board/summaries/${day}.md` };
}

function summaryOnMainVerdict({ day, present, localText, remote }: {
  day: string; present: boolean; localText: string; remote: RemoteSummary;
}): Verdict {
  const words = wordsIn((remote.text as string));
  if (words > SUMMARY_WORDS) return overlongSummaryVerdict(day, words);
  if (present && localText.trim() !== (remote.text ?? "").trim()) return mismatchedSummaryVerdict(day, localText, words);
  return { code: EXIT.WILL_RENDER,
    message: `summary for ${day} is on origin/main, ${words} words. The 08:00 edition will render.` };
}

function overlongSummaryVerdict(day: string, words: number): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `The summary for ${day} is ${words} words on origin/main, over the ${SUMMARY_WORDS}-word `
      + "cap.\nThe 08:00 edition will REFUSE it. Cut it now, while there is somebody awake to." };
}

function mismatchedSummaryVerdict(day: string, localText: string, words: number): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `The ${day} summary on origin/main is NOT the one in your working tree `
      + `(${wordsIn(localText)} words local, ${words} on origin/main).\n`
      + "The 08:00 edition renders from origin/main, so it will publish the version you can see with:\n"
      + `  git show origin/main:docs/board/summaries/${day}.md\n`
      + "If your edit is the one that should ship, push it. If it is not, this is only a note." };
}

function unpushedSummaryVerdict(day: string, localText: string): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `The ${day} summary exists in your working tree and NOT on origin/main `
      + `(${wordsIn(localText)} words, unpushed).\n`
      + "The 08:00 edition renders from origin/main, so as things stand it will REFUSE and there will "
      + "be no edition. This is the state where somebody must act tonight: push it.\n"
      + "Measured 2026-09-06: a push was refused three times for three unrelated reasons and this check "
      + "went on reporting that the edition would render, because it was reading the local file." };
}

/**
 * The same question of a directory, which `git show` cannot answer: it prints a tree listing, not content, so an entry whose content moved would go unreported. Listing with `ls-tree -r` and showing each file is the shape that answers the real question.
 * A file present on one side only is the point, not an edge case: an entry recorded locally and never pushed is a real state. An empty listing is absence, since `ls-tree` reports an empty or missing directory with exit 0, and git cannot track an empty directory.
 * @param relDir the directory's path in the repository
 */
function dirOnOriginMain(relDir: string): { files: Map<string, string> | null; asked: boolean; why: string; } {
  const fetch = fetchOriginMain();
  if (!fetch.ok) return { files: null, asked: false, why: fetch.why };
  const files = filesOnOriginMain(relDir);
  if (files === null) return { files: null, asked: true, why: `no such directory on origin/main (origin/main:${relDir})` };
  return { files, asked: true, why: "read from origin/main" };
}

function filesOnOriginMain(relDir: string): Map<string, string> | null {
  try {
    const files = readJsonFilesOnOriginMain(relDir);
    return files.size === 0 ? null : files;
  } catch (error) {
    void error;
    return null;
  }
}

function readJsonFilesOnOriginMain(relDir: string): Map<string, string> {
  const paths = listJsonOnOriginMain(relDir);
  return new Map(paths.map((rel) => [rel, showOnOriginMain(`origin/main:${rel}`)]));
}

function listJsonOnOriginMain(relDir: string): string[] {
  const listing = execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "--", relDir],
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });
  return listing.split("\n").map((line) => line.trim()).filter((line) => line.endsWith(".json"));
}

/**
 * Reassembles the directory into the one object `reportedDifferences` reads, so a reader is told the same thing whether the entries are stored in one file or many.
 * @param read reads a file's text by its path, or null when it has none
 * @param paths the paths of the record's files
 */
export function assembleReported(read: (rel: string) => string | null, paths: string[]) {
  const pick = (kind: string) => paths.filter((rel) => rel.includes(`/${kind}/`) && rel.endsWith(".json"))
    .map((rel) => { const text = read(rel); return text === null ? null : JSON.parse(text); })
    .filter((entry) => entry !== null)
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const metaPath = paths.find((rel) => rel.endsWith("/meta.json"));
  const metaText = metaPath ? read(metaPath) : null;
  return { ...(metaText ? JSON.parse(metaText) : {}), gates: pick("gates"),
    achievements: pick("achievements") };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
