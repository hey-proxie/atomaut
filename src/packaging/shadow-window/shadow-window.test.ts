import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { shadowTick, gapBetween, COPY_MARKER } from "../../shadow-window-program.ts";
import type { CandidateSpawn } from "../../shadow-window.types.ts";
import { parseShadowRecord } from "../../readings/shadow-reads.ts";
import { lines, MINUTE, orderFor, T1, tree, withRig, writeClosingsTick, writeTick, writeTicks } from "./shadow-window.test.support.ts";
import type { DecideInProcess, SubjectOrder } from "./shadow-window.types.ts";

/** What each candidate module's `decide` answers, run in this process: the real modules run in a child in `shadow-window.e2e.test.ts`. */
const DECIDES: Record<string, DecideInProcess> = {
  identical: (arguments_) => arguments_.rows.map(orderFor),
  dropsFirst: (arguments_) => arguments_.rows.map(orderFor).slice(1),
  notOrders: () => ({ not: "an array" }),
  needsClosingsMap: (arguments_) => [{ causeKey: "blocker-cleared:2849", cause: "blocker-cleared", session: "s", subject: "2849", discriminator: arguments_.closings.get("2849"), prompt: "p" }],
  readsCopyLedger: (_arguments, environment) => lines(join(String(environment.A11IGN_SHADOW_STATE_DIR), "wake-ledger"), String)
    .map((entry) => ({ causeKey: `ledger:${entry}`, cause: "ledger", session: "s", subject: entry, discriminator: "d", prompt: "p" })),
};

/**
 * The candidate's child answered in this process.
 * @param _node the program the runner would start
 * @param arguments_ the child's arguments, whose third names the module
 * @param options what the child would be given
 * @param options.input the tick's args, on its stdin
 * @param options.env its environment
 */
const inThisProcess: CandidateSpawn = (_node, arguments_, { input, env }) => {
  const name = basename(arguments_[2].slice("--module=".length), ".mjs");
  try {
    const decided = DECIDES[name](parseShadowRecord(String(input)), env!);
    return { status: 0, stdout: JSON.stringify(decided), stderr: "", signal: null };
  } catch (error) {
    return { status: 1, stdout: "", stderr: String(error), signal: null };
  }
};

/**
 * `shadowTick` with the candidate answered in this process.
 * @param given what `shadowTick` is given
 */
const tickHere = (given: Parameters<typeof shadowTick>[0]) => shadowTick({ spawn: inThisProcess, ...given });

test("the spawn handed to a tick is the one that runs its candidate, with the candidate's module and the copy it may read", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a"]);
    const asked: unknown[] = [];
    const spawn: CandidateSpawn = (_node, [, ...flags], { env }) => {
      asked.push([...flags, env?.A11IGN_SHADOW_STATE_DIR]);
      return { status: 0, stdout: JSON.stringify([orderFor("from-the-seam")]), stderr: "", signal: null };
    };
    shadowTick({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("identical"), spawn });
    assert.deepEqual(asked, [["--candidate-child", `--module=${fixture.candidate("identical")}`, fixture.copy]]);
    assert.deepEqual(lines(fixture.record)[0].candidate, [orderFor("from-the-seam")]);
  });
});

test("one invocation appends exactly one record carrying the tick, both gates' orders and the difference", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a", "b"]);
    const result = tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("identical") });
    assert.equal(result.status, "RECORDED");
    const [record, ...rest] = lines(fixture.record);
    assert.equal(rest.length, 0, "exactly one record");
    assert.equal(record.tick, T1, "the id #2849 writes is the UTC milliseconds");
    assert.equal(record.utc, new Date(T1).toISOString());
    assert.deepEqual(record.live, ["a", "b"].map(orderFor));
    assert.deepEqual(record.candidate, ["a", "b"].map(orderFor));
    assert.equal(record.candidateExit, 0);
    assert.deepEqual(record.differences, []);
    assert.deepEqual(record.causes, { live: ["ready-row"], candidate: ["ready-row"] });
  });
});

test("POSITIVE CONTROL: a candidate identical to the live gate records an EMPTY difference over a non-empty order list", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a", "b", "c"]);
    tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("identical") });
    const [record] = lines(fixture.record);
    assert.ok(record.live.length > 0 && record.candidate.length === record.live.length, "the empty diff is over real orders");
    assert.deepEqual(record.differences, []);
  });
});

test("POSITIVE CONTROL: a candidate that drops one order is recorded as a difference naming that order's cause key", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a", "b", "c"]);
    tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("dropsFirst") });
    const [record] = lines(fixture.record);
    assert.equal(record.differences.length, 1);
    assert.equal(record.differences[0].causeKey, "row:a");
    assert.deepEqual(record.differences[0].live, orderFor("a"));
    assert.equal(record.differences[0].candidate, null);
  });
});

test("two invocations append two records and rewrite neither; a third with nothing new is QUIET and appends nothing", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a"]);
    writeTick(fixture.live, T1 + 2 * MINUTE, ["a", "b"]);
    const run = () => tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("identical") });
    run();
    const afterOne = readFileSync(fixture.record, "utf8");
    run();
    const afterTwo = readFileSync(fixture.record, "utf8");
    assert.ok(afterTwo.startsWith(afterOne), "the first record is byte-identical after the second invocation");
    assert.deepEqual(lines(fixture.record).map((entry) => entry.tick), [T1, T1 + 2 * MINUTE]);
    assert.equal(run().status, "QUIET");
    assert.equal(readFileSync(fixture.record, "utf8"), afterTwo, "a quiet invocation appends nothing");
  });
});

test("the OLDEST unrecorded tick is taken, not the newest, and a gap in the tick times is recorded rather than hidden", () => {
  withRig((fixture) => {
    writeTicks(fixture.live, [[T1 + 8 * MINUTE, ["e"]], [T1, ["a"]], [T1 + 2 * MINUTE, ["b"]]]);
    const run = () => tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("identical") });
    run(); run(); run();
    const recorded = lines(fixture.record);
    assert.deepEqual(recorded.map((entry) => entry.tick), [T1, T1 + 2 * MINUTE, T1 + 8 * MINUTE]);
    assert.equal(recorded[1].gapBefore, null);
    assert.deepEqual(recorded[2].gapBefore, { missing: 2, firstMissingUtc: new Date(T1 + 4 * MINUTE).toISOString() });
    assert.equal(gapBetween(T1, T1 + 2 * MINUTE + 20_000), null, "a timer's seconds of jitter are not a missed tick");
    assert.equal(gapBetween(null, T1), null, "the first record has nothing before it to be a gap from");
  });
});

test("the live directory's bytes are identical before and after a run", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a", "b"]);
    const before = tree(fixture.live);
    assert.ok(Object.keys(before).length >= 4, "the snapshot holds real entries, subdirectory included");
    tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("identical") });
    assert.deepEqual(tree(fixture.live), before);
  });
});

test("the copy is refreshed at the start of each invocation: a line the live ledger gained between two runs is seen by the second", () => {
  withRig((fixture) => {
    writeTicks(fixture.live, [[T1, ["a"]], [T1 + 2 * MINUTE, ["a"]]]);
    const run = () => tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("readsCopyLedger") });
    run();
    appendFileSync(join(fixture.live, "wake-ledger"), "line-2\n");
    run();
    const [first, second] = lines(fixture.record);
    assert.deepEqual(first.candidate.map((o: SubjectOrder) => o.subject), ["line-1"]);
    assert.deepEqual(second.candidate.map((o: SubjectOrder) => o.subject), ["line-1", "line-2"]);
    assert.ok(readFileSync(join(fixture.copy, COPY_MARKER), "utf8").length > 0, "the copy carries the marker that says the runner made it");
  });
});

test("a candidate that exits 0 with something that is not a list of orders is a difference too", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a"]);
    tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("notOrders") });
    const [record] = lines(fixture.record);
    assert.equal(record.differences[0].causeKey, "candidate-exit:0");
    assert.match(record.differences[0].error, /not a JSON array/);
  });
});

test("POSITIVE CONTROL: the live directory, and a symlink to it, are REFUSED as the copy before any read or write", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a"]);
    const before = tree(fixture.live);
    const link = join(fixture.root, "link-to-live");
    symlinkSync(fixture.live, link);
    for (const copyDirectory of [fixture.live, link]) {
      assert.throws(() => tickHere({ liveDir: fixture.live, copyDir: copyDirectory, recordPath: fixture.record, candidate: fixture.candidate("identical") }), /REFUSING/);
    }
    assert.deepEqual(tree(fixture.live), before, "refusing touched nothing in the live directory");
    assert.throws(() => readFileSync(fixture.record), /ENOENT/, "no record was written");
  });
});

test("a copy or a record path INSIDE the live directory is refused, because either would be a write there", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a"]);
    const before = tree(fixture.live);
    assert.throws(() => tickHere({ liveDir: fixture.live, copyDir: join(fixture.live, "copy"), recordPath: fixture.record, candidate: fixture.candidate("identical") }), /inside the live/);
    assert.throws(() => tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: join(fixture.live, "diff.jsonl"), candidate: fixture.candidate("identical") }), /inside the live/);
    assert.deepEqual(tree(fixture.live), before);
  });
});

test("a non-empty directory the runner did not make is never emptied", () => {
  withRig((fixture) => {
    writeTick(fixture.live, T1, ["a"]);
    mkdirSync(fixture.copy);
    writeFileSync(join(fixture.copy, "somebody-elses.txt"), "keep me\n");
    assert.throws(() => tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("identical") }), /was not made by this runner/);
    assert.equal(readFileSync(join(fixture.copy, "somebody-elses.txt"), "utf8"), "keep me\n");
  });
});

test("POSITIVE CONTROL: the same tick written by the bare JSON.stringify the tap used before #2858 is NOT restored, and is recorded as a difference", () => {
  withRig((fixture) => {
    writeClosingsTick(fixture.live, { tagged: false });
    tickHere({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate("needsClosingsMap") });
    const [record] = lines(fixture.record);
    assert.equal(record.candidateExit, 1, "the Map arrived as {} so `closings.get` threw");
    assert.equal(record.differences[0].causeKey, "candidate-exit:1");
  });
});
