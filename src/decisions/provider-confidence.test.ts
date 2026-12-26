// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads lines this file builds and, for the CLI, one temporary file; nothing here reaches `gh`, `herdr` or `git`
/**
 * The fixture reads no network, no live log and no `gh`: the lines are written here, in the shape `decision-provider.ts`'s `logged` and `settle` write them. The CLI runs with `HOME` set to the temporary directory, so the host declaration it reads is not the live one's.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { confidenceReading, formatConfidenceReading, MAX_WINDOW_MS, parseWindow, main } from "./provider-confidence-program.ts";
import type { AnswerLine, ConfidenceReading, ReadingWindow } from "./provider-confidence.types.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-10-10T08:00:00Z");
const DAY = 24 * HOUR;

/**
 * An answer the provider gave at or over the floor.
 * @param value the answer the provider gave
 * @param confidence the provider's confidence in it
 */
const given = (value: string | number, confidence: number): AnswerLine => ({ value, confidence, fellBack: false });
/**
 * An answer the provider gave and the floor replaced: it keeps `asked` and the confidence, which is how it is told from a refusal.
 * @param confidence the provider's confidence, which is under the floor
 * @param floor the floor that held the answer back
 */
const underFloor = (confidence: number, floor = 0.7): AnswerLine =>
  ({ value: "no", confidence, fellBack: true, asked: "yes", reason: `yes at ${confidence}, under the floor ${floor}` });
/**
 * An answer the provider never gave: a 422, a timeout or a refusal. No confidence, no `asked`.
 * @param reason why the provider gave no answer
 */
const refused = (reason = "the API answered HTTP 422"): AnswerLine => ({ value: "no", fellBack: true, reason });
const decision = (use: string, answers: Record<string, AnswerLine>, { at = NOW - HOUR } = {}) =>
  ({ use, id: "row-1", fields: ["title"], questions: Object.keys(answers), answers, via: "jev", fellBack: false, at });
const readingOf = (lines: readonly unknown[], options: ReadingWindow = {}): ConfidenceReading =>
  confidenceReading(lines, { now: NOW, windowMs: options.windowMs ?? DAY, declaredFloor: options.declaredFloor });
const rowFor = (reading: ConfidenceReading, question: string) => {
  const row = reading.rows.find((r) => r.use === "model-routing" && r.question === question);
  assert.ok(row, `no row for model-routing/${question}: ${JSON.stringify(reading.rows.map((r) => [r.use, r.question]))}`);
  return row;
};

test("one row per use and question, each counting the decisions that asked it", () => {
  const reading = readingOf([
    decision("model-routing", { score: given(3, 0.9), subsystems: given("no", 0.9) }),
    decision("model-routing", { score: given(4, 0.9) }),
    decision("wake-triage", { score: given(2, 0.9) }),
  ]);
  assert.equal(reading.decisions, 3);
  assert.deepEqual(reading.rows.map((r) => [r.use, r.question, r.asked]), [
    ["model-routing", "score", 2], ["model-routing", "subsystems", 1], ["wake-triage", "score", 1],
  ]);
});

test("the under-floor share counts answers the floor held back and NOT a 422, a refusal or a timeout", () => {
  const reading = readingOf([
    decision("model-routing", { score: underFloor(0.61) }),
    decision("model-routing", { score: refused("the API answered HTTP 422") }),
    decision("model-routing", { score: refused("the request timed out") }),
    decision("model-routing", { score: given(4, 0.95) }),
  ]);
  const row = rowFor(reading, "score");
  assert.equal(row.asked, 4);
  assert.equal(row.underFloor, 1, "only the answer carrying a confidence and an `asked` fell for the floor");
  assert.equal(row.otherFallback, 2, "the 422 and the timeout are counted apart");
  assert.equal(row.underFloorShare, 0.25);
});

test("a question that only ever 422s has no confidence and no under-floor share, so it is not read as confident", () => {
  const reading = readingOf([decision("model-routing", { score: refused() }), decision("model-routing", { score: refused() })]);
  const row = rowFor(reading, "score");
  assert.deepEqual([row.asked, row.underFloor, row.otherFallback, row.answered], [2, 0, 2, 0]);
  assert.equal(row.meanConfidence, undefined);
  assert.equal(row.medianConfidence, undefined);
});

test("mean and median run over every answer that carried a confidence, the held-back ones included", () => {
  const oddReading = readingOf([
    decision("model-routing", { score: given(3, 0.9) }),
    decision("model-routing", { score: underFloor(0.5) }),
    decision("model-routing", { score: given(3, 1) }),
    decision("model-routing", { score: refused() }),
  ]);
  const odd = rowFor(oddReading, "score");
  assert.equal(odd.answered, 3);
  assert.ok(Math.abs((odd.meanConfidence ?? NaN) - 0.8) < 1e-9, `mean ${odd.meanConfidence}`);
  assert.equal(odd.medianConfidence, 0.9, "the middle of 0.5, 0.9 and 1, which is not the mean");
  const evenReading = readingOf([decision("model-routing", { score: given(3, 0.4) }), decision("model-routing", { score: given(3, 0.6) })]);
  const even = rowFor(evenReading, "score");
  assert.ok(Math.abs((even.medianConfidence ?? NaN) - 0.5) < 1e-9, "an even count takes the middle two's mean");
});

test("the window keeps `[now - windowMs, now]` and leaves out older lines and lines from the future", () => {
  const lines = [
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW - DAY - 1 }),
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW - DAY }),
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW }),
    decision("model-routing", { score: given(3, 0.9) }, { at: NOW + 1 }),
  ];
  assert.equal(readingOf(lines).decisions, 2, "the one on the start and the one at `now`");
  assert.equal(rowFor(readingOf(lines), "score").asked, 2);
  assert.equal(readingOf(lines, { windowMs: 1 }).decisions, 1, "a narrower window drops the one a day old");
});

test("a line it cannot read is counted and named by position, and a blank line or an outcome line is not one", () => {
  const lines = [
    JSON.stringify(decision("model-routing", { score: given(3, 0.9) })),
    "{not json",
    JSON.stringify({ use: "model-routing", id: "row-1", outcome: "route sonnet/high via jev", at: NOW - HOUR }),
    "",
    "null",
    JSON.stringify(["an", "array"]),
    JSON.stringify({ use: "model-routing", at: NOW - HOUR, answers: { score: { value: 3, fellBack: "yes" } } }),
    JSON.stringify({ use: "model-routing", at: "yesterday", answers: {} }),
  ];
  const reading = readingOf(lines);
  assert.deepEqual(reading.unreadable, { count: 5, lines: [2, 5, 6, 7, 8] });
  assert.equal(reading.decisions, 1, "the readable decision is still counted: an unreadable neighbour does not void the reading");
  assert.match(formatConfidenceReading(reading), /5 log lines could not be read and are not in this reading: line 2, 5, 6, 7, 8\./);
});

test("an unreadable line is named even when it is older than the window, because its time cannot be known", () => {
  assert.equal(readingOf(["{not json"], { windowMs: 1 }).unreadable.count, 1);
});

test("the provider absent is an empty reading that says so, and without any unreadable line says nothing more", () => {
  const reading = readingOf([]);
  assert.deepEqual([reading.decisions, reading.rows, reading.unreadable], [0, [], { count: 0, lines: [] }]);
  assert.match(formatConfidenceReading(reading), /\nno provider decisions in the window$/);
  assert.equal(formatConfidenceReading(readingOf(["{not json"])).includes("no provider decisions in the window"), true, "an empty reading still names what it could not read");
  assert.match(formatConfidenceReading(readingOf(["{not json"])), /1 log line could not be read and is not in this reading: line 1\./);
});

test("the floor beside a row is the latest one a held-back answer named, else the host's declared one, else not known", () => {
  const reading = readingOf([
    decision("model-routing", { score: underFloor(0.5, 0.9), subsystems: given("no", 0.9), covered: given("no", 1) }, { at: NOW - 2 * HOUR }),
    decision("model-routing", { score: underFloor(0.6, 0.7) }, { at: NOW - HOUR }),
    decision("model-routing", { score: underFloor(0.4, 0.8) }, { at: NOW - 3 * HOUR }),
  ], { declaredFloor: 0.7 });
  assert.deepEqual(rowFor(reading, "score").floor, { value: 0.7, from: "lines" }, "the newest line's, not the last one read");
  assert.deepEqual(rowFor(reading, "subsystems").floor, { value: 0.7, from: "declared" });
  const covered = readingOf([decision("model-routing", { covered: given("no", 1) })]);
  assert.equal(rowFor(covered, "covered").floor, undefined);
});

test("the table has one row per question with the floor in it, and a share that is a percentage", () => {
  const tableReading = readingOf([
    decision("model-routing", { score: underFloor(0.61), subsystems: given("no", 0.9) }),
    decision("model-routing", { score: given(3, 0.9), subsystems: refused() }),
  ]);
  const text = formatConfidenceReading(tableReading);
  const score = text.split("\n").find((line) => /^model-routing\s+score\s/.test(line));
  const subsystems = text.split("\n").find((line) => /^model-routing\s+subsystems\s/.test(line));
  assert.match(score ?? "", /^model-routing\s+score\s+2\s+1\s+50%\s+0\s+2\s+0\.76\s+0\.76\s+0\.7$/);
  assert.match(subsystems ?? "", /^model-routing\s+subsystems\s+2\s+0\s+0%\s+1\s+1\s+0\.90\s+0\.90\s+not known$/);
  assert.match(text, /2 decisions asked in the window\./);
});

test("a window is a number and m, h or d, and anything else is refused rather than guessed", () => {
  assert.equal(parseWindow("30m"), 30 * 60_000);
  assert.equal(parseWindow("24h"), DAY);
  assert.equal(parseWindow("7d"), 7 * DAY);
  for (const bad of ["", "24", "h", "0h", "1.5h", "24 h", "-1h", "1w"]) assert.equal(parseWindow(bad), undefined, JSON.stringify(bad));
});

test("a window past what a Date can start is refused, and the widest one that can is accepted (#595)", () => {
  assert.equal(parseWindow("100000000d"), MAX_WINDOW_MS, "the boundary is inside");
  for (const over of ["100000001d", "2400000001h", `${"9".repeat(60)}d`, `${"9".repeat(400)}h`]) assert.equal(parseWindow(over), undefined, over.slice(0, 20));
  assert.equal(readingOf([], { windowMs: MAX_WINDOW_MS }).rows.length, 0, "the widest window still has a start to print");
  assert.match(formatConfidenceReading(readingOf([], { windowMs: MAX_WINDOW_MS })), /^Provider confidence, -\d+-/);
});

test("a window that is not a positive number is a programming error, not an empty reading", () => {
  for (const windowMs of [0, -1, NaN, Infinity, MAX_WINDOW_MS + 1e3]) assert.throws(() => readingOf([], { windowMs }), RangeError);
});


test("the CLI prints the reading of a log file, takes `--since 24h` as the row spells it, and refuses a window it cannot read", async () => {
  const directory = temporaryDirectoryForFile("provider-confidence-");
  const log = join(directory, "decisions");
  const recent = decision("model-routing", { score: underFloor(0.61) }, { at: Date.now() - HOUR });
  const old = decision("model-routing", { score: given(3, 0.99) }, { at: Date.now() - 3 * DAY });
  writeFileSync(log, `${[recent, old].map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  const run = (...arguments_: string[]) => inProcess(asProgram(new URL("./provider-confidence.ts", import.meta.url), arguments_, () => main()), { HOME: directory });
  const day = await run("--since", "24h", `--log=${log}`);
  assert.equal(day.status, 0, day.stderr);
  assert.match(day.stdout, /model-routing\s+score\s+1\s+1\s+100%/);
  const week = await run("--since=7d", `--log=${log}`);
  assert.match(week.stdout, /model-routing\s+score\s+2\s+1\s+50%/);
  const absent = await run(`--log=${join(directory, "absent")}`);
  assert.equal(absent.stdout.includes("no provider decisions in the window"), true, "an absent log is the provider never asked");
  const bad = await run("--since", "yesterday", `--log=${log}`);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /CANNOT ASK: --since takes a number and m, h or d/);
  const overflow = await run(`--since=${"9".repeat(60)}d`, `--log=${log}`);
  assert.equal(overflow.status, 2, `an overflowing window is refused like any other bad one: ${overflow.stderr}`);
  assert.match(overflow.stderr, /CANNOT ASK: --since takes a number/);
  const widest = await run("--since=100000000d", `--log=${log}`);
  assert.equal(widest.status, 0, "the widest window the CLI takes still runs");
  const unknown = await run("--sinse", "24h", `--log=${log}`);
  assert.equal(unknown.status, 2, "an unknown flag is refused, not run on the default");
});
