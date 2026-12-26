// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- judges readings held in memory and drives the check with a stand-in run; no program, no network
/** HEY-441: what the three runs of a file say, how the batches are run, and the opt-out line. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFiles } from "../../../scripts/slow-core/check.ts";
import { judgeFile } from "../../../scripts/slow-core/judge.ts";
import type { Reading } from "../../../scripts/slow-core/judge.types.ts";
import { isOptedOut } from "../../../scripts/slow-core/opt-out.ts";
import type { RunReadings, RunRequest } from "../../../scripts/slow-core/run.types.ts";
import type { Checked, StandInRun } from "./judge.types.ts";

const ran = (programs: number, { passed = true } = {}): Reading => ({ programs, passed });
const texts = (normal: Reading, late: Reading, slow: Reading): string[] => judgeFile({ file: "src/a.e2e.test.ts", normal, late, slow }).map(({ level, text }) => `${level}: ${text}`);

test("a difference of 2 programs passes and one of 3 is red, up and down, in either slow run", () => {
  assert.deepEqual(texts(ran(10), ran(12), ran(8)), []);
  const [late, slow, ...more] = texts(ran(10), ran(13), ran(7));
  assert.match(late!, /^red: src\/a\.e2e\.test\.ts: started 10 programs in the normal run and 13 in the run with programs ended late\./);
  assert.match(slow!, /^red: .*started 10 programs in the normal run and 7 in the run on a slow core\./);
  assert.deepEqual(more, []);
});

test("a file that fails only when slow is red, with both results", () => {
  const [only, ...more] = texts(ran(10), ran(10), ran(10, { passed: false }));
  assert.match(only!, /^red: .*passed in the normal run and failed in the run on a slow core\./);
  assert.deepEqual(more, []);
});

test("a file that fails in the normal run is left to the suite job, whatever the slow runs say", () => {
  assert.deepEqual(texts(ran(10, { passed: false }), ran(40, { passed: false }), {}), ["skipped: src/a.e2e.test.ts: fails in the normal run too, so it is left to the `suite` job."]);
});

test("a run that wrote no count or no result makes the file red as not judged", () => {
  assert.match(texts(ran(10), { passed: true }, ran(10))[0]!, /^red: .*could not judge it, the run with programs ended late/);
  assert.match(texts({}, ran(10), ran(10))[0]!, /^red: .*could not judge it, the normal run/);
});

const FILES = ["a", "b", "c", "d", "e"];
const reading = (request: RunRequest, programs: number): RunReadings => new Map(request.files.map((file) => [file, ran(programs)]));

/** The check over {@link FILES} with `run`, the files of `onTime` opting out, and what it said and asked for. */
async function checked(run: StandInRun, onTime: string[] = []): Promise<Checked> {
  const said: string[] = [];
  const asked: string[] = [];
  const green = await checkFiles({
    root: "/", files: FILES, onTime: new Set(onTime), core: 0, budgetMs: 210_000, say: (line) => { said[said.length] = line; },
    run: (request) => {
      asked[asked.length] = `${request.mode} ${request.files.join("")}`;
      return Promise.resolve(run(request));
    },
  });
  return { green, said: said.join("\n"), asked };
}

test("files run in batches, each three ways, and a file that opts out is left out of the late run and named", async () => {
  const { green, said, asked } = await checked((request) => reading(request, 5), ["a", "e"]);
  assert.equal(green, true);
  assert.deepEqual(asked, ["normal abcd", "late bcd", "slow abcd", "normal e", "slow e"]);
  assert.match(said, /^::notice::a: opts out of the late end/m);
  assert.match(said, /a -- normal: 5 programs, pass; late end: not run; slow core: 5 programs, pass/);
});

test("a red file makes the check red", async () => {
  const { green, said } = await checked((request) => reading(request, request.mode === "late" ? 9 : 5));
  assert.equal(green, false);
  assert.match(said, /^::error::a: started 5 programs in the normal run and 9/m);
});

test("files the time did not reach are warned about and are not red", async () => {
  const { green, said } = await checked((request) => (request.files[0] === "e" ? null : reading(request, 5)));
  assert.equal(green, true);
  assert.match(said, /^::warning::e: not judged in full, the 210 s for test runs ended first\.$/m);
});

test("a batch with one unfinished run warns of every file left, and what a finished run showed is still red", async () => {
  const unfinished = await checked((request) => (request.mode === "slow" ? null : reading(request, 5)));
  assert.equal(unfinished.green, true);
  assert.equal(unfinished.said.match(/^::warning::/gm)?.length, FILES.length);
  const shown = await checked((request) => (request.mode === "slow" ? null : reading(request, request.mode === "late" ? 9 : 5)));
  assert.equal(shown.green, false);
  assert.match(shown.said, /^::error::a: started 5 programs in the normal run and 9/m);
  const redBefore = await checked((request) => (request.files[0] === "e" ? null : reading(request, request.mode === "late" ? 9 : 5)));
  assert.equal(redBefore.green, false);
});

const line = (rest: string): string => `import x;\n// slow-core: ${rest}\n`;

test("the opt-out line needs a reason", () => {
  assert.equal(isOptedOut("a", line("no-late-end -- it measures how fast a program is ended")), true);
  assert.equal(isOptedOut("a", "const quoted = \"// slow-core: no-late-end\";\n"), false);
  assert.throws(() => isOptedOut("src/a.e2e.test.ts", line("no-late-end")), /^Error: src\/a\.e2e\.test\.ts: .* needs a reason/);
  assert.throws(() => isOptedOut("a", line("no-late-end -- ")), /needs a reason/);
});
