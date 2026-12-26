// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the CI ledger's sums over runs in memory, and its file in a temporary directory
/** HEY-26: the weighted CI minutes of the settled runs, by UTC day and ISO week. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import { ciDaysPath, emptyLedger, isDoneWith, loadLedger, readCiWeeks, recordSettled, RUNS_KEPT_DAYS, saveLedger, weeksOf } from "./ledger.ts";
import type { CiLedger } from "./ledger.types.ts";
import type { InLedgerFile } from "./ledger.types.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-10-29T12:00:00Z");

const STARTED = "2026-10-28T10:00:00Z";

/** A job on the runner `label` that ran for `minutes`. */
const job = (label: string, minutes: number): BranchCiRun["jobs"][number] => ({ labels: [label], startedAt: STARTED, completedAt: new Date(Date.parse(STARTED) + minutes * 60_000).toISOString() });

/** A settled run `id` created at `createdAt` with `jobs`, its head `sha-<id>`. */
const run = (id: number, createdAt: string, jobs: BranchCiRun["jobs"]): BranchCiRun => ({ id, headSha: `sha-${id}`, createdAt, status: "completed", jobs });

const macAndLinux = run(1, "2026-10-28T23:59:00Z", [job("macos-14", 10), job("ubuntu-latest", 5)]);
const begun = (since = "2026-10-01"): CiLedger => ({ since, runs: {}, days: {} });

test("a day's minutes are summed by weight: 10 macOS and 5 Linux minutes are 105 weighted, 1 push and the run's jobs", () => {
  const day = recordSettled(begun(), [macAndLinux], NOW).days["2026-10-28"]!;
  assert.deepEqual([day.weighted, day.minutes, day.jobs, day.heads], [105, 15, 2, ["sha-1"]]);
  assert.deepEqual([day.byOs.macos.weighted, day.byOs.linux.weighted], [100, 5]);
});

test("an attempt counts once: the same attempt read again, even with more jobs, changes nothing", () => {
  const once = recordSettled(begun(), [macAndLinux], NOW);
  assert.equal(recordSettled(once, [macAndLinux], NOW), once);
  const late = run(1, "2026-10-28T23:59:00Z", [job("macos-14", 90)]);
  assert.equal(recordSettled(once, [late], NOW), once);
  assert.equal(recordSettled(begun(), [macAndLinux, macAndLinux], NOW).days["2026-10-28"]!.weighted, 105, "twice in one read is once");
});

/** A job on a Linux runner that began `hours` after {@link STARTED} and ran for `minutes`. */
const later = (hours: number, minutes: number): BranchCiRun["jobs"][number] => {
  const began = Date.parse(STARTED) + hours * 3_600_000;
  return { labels: ["ubuntu-latest"], startedAt: new Date(began).toISOString(), completedAt: new Date(began + minutes * 60_000).toISOString() };
};

/** The run {@link macAndLinux} run again: the same id, its record holding the jobs of both attempts. */
const secondAttempt: BranchCiRun = { ...macAndLinux, attempt: 2, jobs: [...macAndLinux.jobs, later(1, 7)] };

test("a run and its second attempt are both counted once, on the day the run was created", () => {
  const first = recordSettled(begun(), [{ ...macAndLinux, attempt: 1 }], NOW);
  const both = recordSettled(first, [secondAttempt], NOW);
  const day = both.days["2026-10-28"]!;
  assert.deepEqual([day.weighted, day.minutes, day.jobs, day.heads], [112, 22, 3, ["sha-1"]]);
  assert.equal(recordSettled(both, [secondAttempt], NOW), both);
  assert.equal(recordSettled(both, [{ ...macAndLinux, attempt: 1 }], NOW), both, "an earlier attempt adds nothing");
});

test("only the second attempt ever seen, or both in one read, comes to the same totals", () => {
  const apart = recordSettled(recordSettled(begun(), [macAndLinux], NOW), [secondAttempt], NOW);
  assert.deepEqual(recordSettled(begun(), [secondAttempt], NOW), apart);
  assert.deepEqual(recordSettled(begun(), [macAndLinux, secondAttempt], NOW), apart);
});

test("a third attempt adds only what began after the second", () => {
  const second = recordSettled(recordSettled(begun(), [macAndLinux], NOW), [secondAttempt], NOW);
  const third = recordSettled(second, [{ ...secondAttempt, attempt: 3, jobs: [...secondAttempt.jobs, later(2, 4)] }], NOW);
  assert.equal(third.days["2026-10-28"]!.minutes, 26);
});

test("the ledger is done with an attempt once it has counted it, and not for an earlier one only", () => {
  const first = recordSettled(begun(), [macAndLinux], NOW);
  assert.deepEqual([isDoneWith(first, macAndLinux, NOW), isDoneWith(first, secondAttempt, NOW)], [true, false]);
  assert.equal(isDoneWith(recordSettled(first, [secondAttempt], NOW), secondAttempt, NOW), true);
});

test("a ledger written without attempts loads, and a run it holds is recorded as it is seen and adds nothing", () => inState(async (path) => {
  const old = withoutKeys(recordSettled(begun(), [macAndLinux], NOW), "attempts");
  saveLedger(path, old);
  const loaded = loadLedger(path)!;
  const seen = recordSettled(loaded, [secondAttempt], NOW);
  assert.deepEqual([seen.days, isDoneWith(seen, secondAttempt, NOW)], [old.days, true]);
  const third = recordSettled(seen, [{ ...secondAttempt, attempt: 3, jobs: [...secondAttempt.jobs, later(2, 4)] }], NOW);
  assert.equal(third.days["2026-10-28"]!.minutes, 19);
}));

test("a ledger whose attempts are not what the board writes is refused", () => inState(async (path) => {
  saveLedger(path, begun());
  for (const attempts of [[], { 1: null }, { 1: { attempt: 2 } }, { 1: { attempt: "2", through: 0 } }]) {
    const body = JSON.stringify({ ...begun(), attempts });
    assert.deepEqual(await refusal(path, body), [false, true, true], body);
  }
}));

test("a job of the next attempt read while still running is counted when that attempt settles", () => {
  const running = { ...later(1, 7), completedAt: null };
  const first = recordSettled(begun(), [{ ...macAndLinux, jobs: [...macAndLinux.jobs, running] }], NOW);
  const day = recordSettled(first, [secondAttempt], NOW).days["2026-10-28"]!;
  assert.deepEqual([day.minutes, day.jobs], [22, 3]);
});

test("a job whose start cannot be read leaves a ledger that loads", () => inState(async (path) => {
  const ledger = recordSettled(begun(), [{ ...macAndLinux, jobs: [{ ...later(0, 1), startedAt: "" }] }], NOW);
  saveLedger(path, ledger);
  assert.deepEqual(loadLedger(path), ledger);
}));

test("a run that has not completed, or whose time cannot be read, is not added", () => {
  const unsettled = begun();
  const running = { ...run(2, "2026-10-28T10:00:00Z", [job("ubuntu-latest", 5)]), status: "in_progress" as const };
  const runs = [running, run(3, "yesterday", [job("ubuntu-latest", 5)])];
  assert.equal(recordSettled(unsettled, runs, NOW), unsettled);
});

test("a second run on the day adds to it: a head already counted is no new push", () => {
  const second = { ...run(2, "2026-10-28T08:00:00Z", [job("windows-latest", 3)]), headSha: "sha-1" };
  const third = run(3, "2026-10-28T09:00:00Z", [job("ubuntu-latest", 1)]);
  const day = recordSettled(recordSettled(begun(), [macAndLinux], NOW), [second, third], NOW).days["2026-10-28"]!;
  assert.deepEqual([day.weighted, day.minutes, day.jobs, day.heads], [112, 19, 4, ["sha-1", "sha-3"]]);
  assert.deepEqual([day.byOs.windows.weighted, day.byOs.linux.weighted], [6, 6]);
});

test("a run older than the ids kept is not counted again once its id is dropped, and the days are kept whole", () => {
  const first = recordSettled(begun(), [macAndLinux], NOW);
  const later = NOW + (RUNS_KEPT_DAYS + 1) * DAY;
  const fresh = run(9, new Date(later).toISOString(), [job("ubuntu-latest", 1)]);
  const after = recordSettled(first, [macAndLinux, fresh], later);
  assert.deepEqual([Object.keys(after.runs), Object.keys(after.attempts!)], [["9"], ["9"]]);
  assert.equal(after.days["2026-10-28"]!.weighted, 105);
  assert.equal(recordSettled(after, [macAndLinux, fresh], later), after, "the dropped run is still held by the board, and is not added again");
});

test("the weekly totals: two whole ISO weeks and the week so far, a head pushed on two days being one push", () => {
  const ledger = recordSettled(begun(), [
    run(1, "2026-10-12T00:00:00Z", [job("macos-14", 10)]),
    { ...run(2, "2026-10-18T23:59:59Z", [job("ubuntu-latest", 5)]), headSha: "sha-1" },
    run(3, "2026-10-19T00:00:00Z", [job("ubuntu-latest", 7)]),
    run(4, "2026-10-28T10:00:00Z", [job("ubuntu-latest", 2)]),
  ], NOW);
  assert.deepEqual(weeksOf(ledger, NOW), {
    before: { from: "2026-10-12", weighted: 105, pushes: 1, jobs: 2 },
    last: { from: "2026-10-19", weighted: 7, pushes: 1, jobs: 1 },
    current: { from: "2026-10-26", weighted: 2, pushes: 1, jobs: 1 },
  });
});

test("a week that began before the ledger did is not shown as a low total", () => {
  const weeks = weeksOf(begun("2026-10-14"), NOW);
  assert.deepEqual([weeks.before, weeks.last?.from], [null, "2026-10-19"]);
  assert.deepEqual([weeksOf(emptyLedger(NOW), NOW).before, weeksOf(emptyLedger(NOW), NOW).last], [null, null]);
});

/** What `use` makes of the ledger's path in a state directory of its own. */
async function inState(use: InLedgerFile): Promise<void> {
  const stateDirectory = mkdtempSync(join(tmpdir(), "ci-ledger-"));
  try {
    await use(ciDaysPath(stateDirectory));
  } finally {
    rmSync(stateDirectory, { recursive: true, force: true });
  }
}

test("the file is ci-days.json in the tickets directory, read back as written", () => inState(async (path) => {
  assert.match(path, /\/tickets\/ci-days\.json$/);
  assert.equal(loadLedger(path), null);
  const none = await readCiWeeks(path, NOW);
  assert.deepEqual("unreadable" in none ? none : [none.last, none.before, none.current.weighted], [null, null, 0]);
  const ledger = recordSettled(begun(), [macAndLinux], NOW);
  saveLedger(path, ledger);
  assert.deepEqual(loadLedger(path), ledger);
  assert.deepEqual(await readCiWeeks(path, NOW), weeksOf(ledger, NOW));
}));

/** What a file holding `text` at `path` comes to: whether the sweep's read throws, what the route says of it, and whether it is left as it was. */
async function refusal(path: string, text: string): Promise<unknown[]> {
  writeFileSync(path, text);
  const read = attempt(() => loadLedger(path));
  const view = await readCiWeeks(path, NOW);
  return [read.ok, "unreadable" in view && view.unreadable.includes("ci-days.json cannot be read"), readFileSync(path, "utf8") === text];
}

test("a file that is not a ledger is refused, never read as empty", () => inState(async (path) => {
  saveLedger(path, begun());
  assert.deepEqual(await refusal(path, "{"), [false, true, true]);
  assert.deepEqual(await refusal(path, "{}"), [false, true, true]);
  const weighted = JSON.stringify({ ...begun(), days: { "2026-10-28": { weighted: "105" } } });
  assert.deepEqual(await refusal(path, weighted), [false, true, true]);
}));

/** A ledger as the board writes it, with `over` in place of those parts of its day. */
function withDay(over: Readonly<Record<string, unknown>>): string {
  const ledger = recordSettled(begun(), [macAndLinux], NOW);
  return JSON.stringify({ ...ledger, days: { "2026-10-28": { ...ledger.days["2026-10-28"], ...over } } });
}

test("a day whose runner spends are not the whole of what the board writes is refused, so no later run is added to it", () => inState(async (path) => {
  const { byOs } = recordSettled(begun(), [macAndLinux], NOW).days["2026-10-28"]!;
  saveLedger(path, begun());
  const broken = [
    { byOs: { ...byOs, linux: null } },
    { byOs: { linux: byOs.linux, windows: byOs.windows, macos: byOs.macos } },
    { byOs: { ...byOs, macos: { ...byOs.macos, weighted: "100" } } },
    { heads: [1] },
    { minutes: null },
  ];
  for (const over of broken) assert.deepEqual(await refusal(path, withDay(over)), [false, true, true], JSON.stringify(over));
}));
