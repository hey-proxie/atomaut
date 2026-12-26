// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure, and a scratch state folder: no plugin runs and nothing is read from GitHub
import type { PluginCheck } from "../../plugins/manifest.types.ts";
import { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { changesOf, SAID_FILE, sayRowChanges } from "./plugin-row-changes.ts";

const QUIET_READS = { missed: () => {}, answered: () => {} };

const failing = (detail: string) => ({ name: "merge flow", ok: false, detail, fix: "add the flow" });
const passing = { name: "merge flow", ok: true, detail: "every repository has a merge flow", fix: null };

test("A11-274: a failing row is said once with its fix, again when its detail changes, and once when it passes", () => {
  const first = changesOf({}, { github: [failing("a11ign/.github: no merge queue"), { ...passing, name: "stacked pull requests" }] });
  assert.deepEqual(first.lines, ["plugin github: merge flow fails: a11ign/.github: no merge queue (fix: add the flow)"], "a passing row never said failing says nothing");
  assert.deepEqual(changesOf(first.said, { github: [failing("a11ign/.github: no merge queue")] }).lines, [], "the same detail is not said again");
  const changed = changesOf(first.said, { github: [failing("a11ign/new: auto-merge is not allowed")] });
  assert.deepEqual(changed.lines, ["plugin github: merge flow fails: a11ign/new: auto-merge is not allowed (fix: add the flow)"]);
  const passed = changesOf(changed.said, { github: [passing] });
  assert.deepEqual([passed.lines, passed.said], [["plugin github: merge flow passes now"], {}]);
  assert.deepEqual(changesOf(passed.said, { github: [passing] }).lines, [], "and is not said passing again");
});

test("A11-274: a plugin not checked in a run keeps what was said of it, and a row a checked plugin no longer has is forgotten silently", () => {
  const said = { "github/merge flow": "a11ign/.github: no merge queue", "linear/token": "no token" };
  const { lines, said: next } = changesOf(said, { linear: [] });
  assert.deepEqual([lines, next], [[], { "github/merge flow": "a11ign/.github: no merge queue" }]);
});

test("A11-274: what was said is kept in the state folder, so a board that restarts says nothing it has said; an unreadable record says it again", () => {
  const directory = temporaryDirectory("plugin-row-changes-");
  const said: string[] = [];
  const rows = { github: [failing("a11ign/.github: no merge queue")] };
  sayRowChanges(directory, rows, { log: (line: string) => { said.push(line); }, reads: QUIET_READS });
  sayRowChanges(directory, rows, { log: (line: string) => { said.push(line); }, reads: QUIET_READS });
  assert.equal(said.length, 1);
  const recorded = readFileSync(join(directory, SAID_FILE), "utf8");
  assert.deepEqual(JSON.parse(recorded), { "github/merge flow": "a11ign/.github: no merge queue" });
  writeFileSync(join(directory, SAID_FILE), "not json");
  sayRowChanges(directory, rows, { log: (line: string) => { said.push(line); }, reads: QUIET_READS });
  assert.equal(said.length, 2);
  sayRowChanges(join(directory, "absent"), rows, { log: (line: string) => { said.push(line); }, reads: QUIET_READS });
  assert.equal(said.length, 3, "a record that cannot be written leaves the change to be said again");
});

const LATE = { name: "plugin github", ok: false, detail: "its checks did not finish within 10 seconds", fix: "run atomaut doctor to see them" };

test("HEY-448: a plugin's late checks are info, keep what was said of its other rows, and are an error once they stay late", () => {
  const directory = temporaryDirectory("plugin-rows-");
  const clock = { at: 0 };
  const lines: string[] = [];
  const reads = new RepeatedReads({ now: () => clock.at, calls: createCallLedger(() => clock.at), log: (line) => void lines.push(line) });
  const run = (checks: readonly PluginCheck[]) => sayRowChanges(directory, { github: checks }, { log: (line) => void lines.push(line), reads });
  const failing = { name: "token", ok: false, detail: "no token", fix: null };
  run([failing]);
  run([LATE]);
  clock.at += 11 * 60_000;
  run([LATE]);
  run([failing]);
  assert.deepEqual(lines, [
    "plugin github: token fails: no token",
    "plugin github fails: its checks did not finish within 10 seconds (fix: run atomaut doctor to see them) level=info",
    "plugin github fails: its checks did not finish within 10 seconds (fix: run atomaut doctor to see them); it has failed for 11 minutes level=error",
    "answers again after 11 minutes: plugin github fails: its checks did not finish within 10 seconds (fix: run atomaut doctor to see them) level=info",
  ]);
});

test("HEY-448: checks that could not run are not late ones, and are said as a failing row", () => {
  const lines: string[] = [];
  const broken = { name: "plugin github", ok: false, detail: "its checks could not run: boom", fix: null };
  sayRowChanges(temporaryDirectory("plugin-rows-"), { github: [broken] }, { log: (line) => void lines.push(line), reads: QUIET_READS });
  assert.deepEqual(lines, ["plugin github: plugin github fails: its checks could not run: boom"]);
});
