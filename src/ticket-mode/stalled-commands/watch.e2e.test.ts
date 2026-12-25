// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- starts and ends a local shell and node; nothing here reaches `gh`, `herdr` or `git`
/** HEY-367: the guard on this machine's /proc tells a real hung command once, naming it and its open child */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { liveGuardReads } from "./live.ts";
import { hungCommand } from "./tree-fixture.ts";
import { StalledCommands } from "./watch.ts";
import type { StalledNotice } from "./watch.types.ts";

const UNIT = "agent-org-run-HEY_1";
const SCOPE = `${UNIT}-1.scope`;
const LOOK_MS = 500;
const STALL_MS = 3_000;

/** A temporary directory with the planted command's output directory and a slice of one scope. */
function plantedRoot(): string {
  const root = temporaryDirectory("stalled-commands-");
  mkdirSync(join(root, "tasks"));
  mkdirSync(join(root, "slice", SCOPE), { recursive: true });
  return root;
}

/** What a guard told of the processes `pids`, planted in the slice under `root`. */
async function toldOf(root: string, pids: readonly number[]): Promise<StalledNotice[]> {
  writeFileSync(join(root, "slice", SCOPE, "cgroup.procs"), `${pids.join("\n")}\n`);
  const told: StalledNotice[] = [];
  await lookFor(guardOver(join(root, "slice"), told));
  return told;
}

/** Have `guard` look at the planted tree every half second for twice the stall time. */
async function lookFor(guard: StalledCommands): Promise<void> {
  for (const end = Date.now() + 2 * STALL_MS; Date.now() < end;) await lookOnce(guard);
}

/** One look of `guard` at the planted tree, then the pause to the next. */
async function lookOnce(guard: StalledCommands): Promise<void> {
  guard.onSample(hostSample({ at: Date.now(), scopes: [scopeSample({ unit: UNIT, scope: SCOPE, bytes: 1 })] }));
  await guard.settled();
  await new Promise((done) => setTimeout(done, LOOK_MS));
}

/** A guard on this machine's reads over the slice at `sliceDirectory`, which puts what it says into `told`. */
function guardOver(sliceDirectory: string, told: StalledNotice[]): StalledCommands {
  return new StalledCommands({
    ...liveGuardReads(async () => sliceDirectory), fleetCommand: () => ["fleet"], frozen: () => [], log: (line) => assert.fail(line),
    tell: async (_unit, notice) => {
      told.push(notice);
      return "told";
    },
  }, { stallAfterMs: STALL_MS, lookEveryMs: LOOK_MS });
}

test("HEY-367: a planted hung child is told once on a real process tree", { skip: process.platform !== "linux" }, async () => {
  const root = plantedRoot();
  await using hung = await hungCommand(join(root, "tasks", "bplanted1.output"));
  assertToldOnce(await toldOf(root, hung.pids), hung.pids[1]!);
});

/** That `told` is the one notice of the planted command, with `child` as its open child. */
function assertToldOnce(told: readonly StalledNotice[], child: number): void {
  assert.deepEqual(told.map(({ task }) => task), ["bplanted1"]);
  assert.match(told[0]!.text, new RegExp(String.raw`Still open: node \(pid ${child}\)`));
}
