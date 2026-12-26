// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` or file outside a temp directory is touched; the merged pull requests are the fake code host's, the acceptance files and the clock are fixtures, and every other `gh` is a script that exits 1 (agent-org#1092; A11-160, step 8)
/**
 * a11ign/agent-org#1092: THE RETRO'S MEMORY IS WRITTEN AS IT IS READ. The memory was written only after a class had finished, so a class the gate SIGTERMed kept nothing and the
 * next tick read every acceptance file again. Now each new acceptance text and each new merged mark is kept the moment it is read, and a class that reaches an item past the
 * tick's budget stops inside itself: the items it did not reach read `unknown`, the class is not kept as read, and nothing is offered.
 *
 * THE CONTROL is the first test: a read that never fails reads all forty files once, and a second run reads none. THE CUT is the second: a read that dies on the 21st file
 * (the gate's SIGTERM) leaves twenty kept, and the second run reads the other twenty. The third and fourth run the same budget through `retrospectiveTick`: the first tick stops
 * inside `inert options` after six files, logs it and offers nothing; the second reads only the thirty-four the first did not reach, and offers the order.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as orgRetro from "../../org-retro.ts";
import * as retroPatterns from "../../org-retro/retro-window-and-journal-patterns.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { holdRepository, withRepositoryReads, type FakeForeignPull } from "../../plugins/fakes/reports/code-host-health.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { FakeClock } from "../fixtures/fake-clock.ts";
import type { AcceptanceReadHook } from "./org-retro-kept-as-read.types.ts";

const MIN = 60_000;
const NOW = Date.parse("2026-10-12T01:00:00Z");
const NEXT_TICK = NOW + 2 * MIN;
const FILES = 40;
const TRACKER = "o/tracker";
const CODE = "o/code";
const DECLARATION: any = { tracker: [{ key: "", repo: TRACKER }], code: [{ key: "", repo: CODE }] };
const ACCEPTANCE_TEXT = "option: on\n";

/** `gh` and `journalctl` answer nothing, so every other read the tick makes is refused (a reading that says so), and HOME is empty. */
function installRefusingTools() {
  const bin = temporaryDirectoryForFile("retro-kept-tools-");
  for (const name of ["gh", "journalctl"]) writeRefusingTool(bin, name);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.HOME = temporaryDirectoryForFile("retro-kept-home-");
}

/**
 * Writes `name` into `bin` as an executable that exits 1.
 * @param bin the directory the script is written into
 * @param name the file name of the script
 */
function writeRefusingTool(bin: string, name: string): void {
  const script = join(bin, name);
  writeFileSync(script, "#!/bin/sh\nexit 1\n");
  chmodSync(script, 0o755);
}
installRefusingTools();

/** Merged pull request `n` of `CODE`, merged `n` minutes ago, with the acceptance file it added at its own merge commit. */
const sha = (n: number) => n.toString(16).padStart(40, "0");
const merged = (pullNumber: number): FakeForeignPull => ({
  number: pullNumber, body: `Closes ${TRACKER}#${4000 + pullNumber}`, headRefName: `agent/row-${pullNumber}`, labels: [], isDraft: false, armed: false, merged: true, comments: [],
  mergedAt: new Date(NOW - pullNumber * MIN).toISOString(), updatedAt: new Date(NOW - pullNumber * MIN).toISOString(), createdAt: new Date(NOW - pullNumber * MIN).toISOString(),
  mergeCommit: sha(pullNumber), files: [`.acceptance/row-${pullNumber}.md`],
});
const FIXTURE = Array.from({ length: FILES }, (_, i) => merged(i + 1));

afterEach(() => forgetActivation());

/**
 * The memory the state entry holds after a run, as the next tick reads it.
 * @param directory the state directory the run wrote
 */
const keptContents = (directory: string) => {
  const memory = JSON.parse(readFileSync(join(directory, orgRetro.RETRO_READS_FILE), "utf8"));
  return Object.keys(memory.contents);
};

test("THE CONTROL: a read that never fails reads each of the forty files once, and a second run reads none", () => {
  forge();
  const directory = temporaryDirectory("retro-kept-control-");
  const first = acceptanceFile();
  const inert = retroPatterns.readInertOptions({ now: NOW, declaration: DECLARATION, readFile: first.readFile, recorded: [], memory: orgRetro.readRetroReads(directory) });
  assert.notEqual(inert, null);
  assert.equal(first.reads(), FILES, "forty acceptance reads on the first run");
  assert.equal(keptContents(directory).length, FILES, "every text is kept");

  const second = acceptanceFile();
  retroPatterns.readInertOptions({ now: NOW, declaration: DECLARATION, readFile: second.readFile, recorded: [], memory: orgRetro.readRetroReads(directory) });
  assert.equal(second.reads(), 0, "no acceptance read on the second run: the memory answers all forty");
});

test("THE CUT: a read that dies on the 21st file keeps the twenty it read, and the next run reads only the other twenty", () => {
  forge();
  const directory = temporaryDirectory("retro-kept-cut-");
  const dying = acceptanceFile((count) => {
    if (count === 21) throw new Error("SIGTERM: the gate's tick was cut");
  });
  assert.throws(() => retroPatterns.readInertOptions({ now: NOW, declaration: DECLARATION, readFile: dying.readFile, recorded: [], memory: orgRetro.readRetroReads(directory) }), /SIGTERM/);
  assert.equal(dying.reads(), 21, "the twenty-first read is the one that died");
  assert.equal(keptContents(directory).length, 20, "the twenty texts read before the cut are on disk, though no class finished");

  const resumed = acceptanceFile();
  const inert = retroPatterns.readInertOptions({ now: NOW, declaration: DECLARATION, readFile: resumed.readFile, recorded: [], memory: orgRetro.readRetroReads(directory) });
  assert.notEqual(inert, null);
  assert.equal(resumed.reads(), 20, "call counts 20 then 20, not 20 then 40");
  assert.equal(keptContents(directory).length, FILES);
});

/**
 * One gate tick of the daily retrospective with the inert read's acceptance files as the class that spends the clock: `costMs` on the fake clock for each file read. `readRetroClasses`
 * is given the inert read directly, so the other classes are the real ones, refused as the tool says.
 * @param options the state directory, the time, the clock, the cost and the reader of the tick
 * @param options.stateDir the state directory the tick reads and writes
 * @param options.now the time of the tick
 * @param options.clock the clock the tick's budget is read from
 * @param options.costMs the milliseconds each acceptance file read advances the clock by
 * @param options.readFile the acceptance reader the inert read calls
 */
function tickWith({ stateDir, now, clock, costMs, readFile }: { stateDir: string; now: number; clock: FakeClock; costMs: number; readFile: ReturnType<typeof acceptanceFile>["readFile"] }) {
  forge();
  const said: string[] = [];
  const orders = orgRetro.retrospectiveTick({
    now, stateDir, log: (line) => { said.push(line); }, readLedger: () => "", readUntiered: () => null,
    read: (where) => orgRetro.readWhenDoraIsRead(where, {
      dora: { repositories: [] },
      readRest: (rest) => orgRetro.readRetroClasses({
        ...rest,
        readInertOptionReading: (at, recorded) => retroPatterns.readInertOptions({ now: at, declaration: DECLARATION, readFile: (repository, path, ref) => { clock.advance(costMs); return readFile(repository, path, ref); }, recorded, memory: rest.memory }),
      }, { budgetMs: orgRetro.RETRO_TICK_BUDGET_MS, clock: () => clock.now() }),
    }),
  });
  return { orders: orders.filter((order) => order.cause === "org-retrospective"), said };
}

/**
 * The consumer's file and each acceptance file at its merge commit. A call with a `ref` is an acceptance read: `onRead` runs first (it may cost the clock, or throw as the
 * gate's SIGTERM does), and the count is the reads made.
 */
function acceptanceFile(onRead: AcceptanceReadHook = () => {}) {
  let reads = 0;
  const readFile = (_repository: string, _path: string, ref?: string): string | null => {
    if (ref === undefined) return "";
    reads += 1;
    onRead(reads);
    return ACCEPTANCE_TEXT;
  };
  return { readFile, reads: () => reads };
}

/** The fake code host the inert read asks (A11-160, step 8): the merged pull requests of the look-back, all of `CODE`'s; no other list is held. */
function forge() {
  const host = withRepositoryReads(createFakeCodeHost());
  holdRepository(host.rowsWorld, TRACKER);
  holdRepository(host.rowsWorld, CODE, { pulls: FIXTURE });
  substituteCodeHost(host);
}

test("A CLASS PAST THE BUDGET STOPS INSIDE ITSELF: six files are read, the class is named with its count, and nothing is offered", () => {
  const directory = temporaryDirectory("retro-kept-budget-");
  const clock = new FakeClock(NOW);
  const files = acceptanceFile();
  const first = tickWith({ stateDir: directory, now: NOW, clock, costMs: 10 * 1000, readFile: files.readFile });
  assert.equal(first.orders.length, 0, "no order while the class is cut");
  assert.equal(first.said.includes("org-retro: inert options stopped after 6 of 40 files; no org-retrospective order until every class is read.\n"), true, first.said.join(""));
  assert.equal(files.reads(), 6, "the reads that began inside the budget, and no more");
  assert.equal(keptContents(directory).length, 6, "the six texts are kept as they were read");
  const classes = JSON.parse(readFileSync(join(directory, orgRetro.RETRO_CLASSES_FILE), "utf8")).classes;
  assert.equal(Object.hasOwn(classes, "inert options"), false, "the cut class is not kept as read, so the next tick reads it again");
});

test("THE RESUME: the next tick reads the thirty-four files the first did not reach, and offers the order", () => {
  const directory = temporaryDirectory("retro-kept-resume-");
  const clock = new FakeClock(NOW);
  tickWith({ stateDir: directory, now: NOW, clock, costMs: 10 * 1000, readFile: acceptanceFile().readFile });

  clock.set(NEXT_TICK);
  const rest = acceptanceFile();
  const second = tickWith({ stateDir: directory, now: NEXT_TICK, clock, costMs: 0, readFile: rest.readFile });
  assert.equal(rest.reads(), 34, "the six kept texts are not read again");
  assert.equal(second.orders.length, 1, "every class is read, so the order is offered once");
  assert.equal(second.said.some((line) => line.includes("stopped after")), false);
  assert.equal(keptContents(directory).length, FILES);
});
