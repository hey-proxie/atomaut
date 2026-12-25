// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads lines this file builds and, for the CLI, one temporary file; nothing here reaches `gh`, `herdr` or `git`
/**
 * The fixture reads no network, no live log and no `gh`: the lines are written here, in the shape `decision-provider.ts`'s `logged` and `settle` write them. The CLI runs with `HOME` set to the temporary directory, so the host declaration it reads is not the live one's.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-10-10T08:00:00Z");
const DAY = 24 * HOUR;

type Answer = Record<string, unknown>;
/**
 * An answer the provider gave at or over the floor.
 * @param value the answer the provider gave
 * @param confidence the provider's confidence in it
 */
const given = (value: string | number, confidence: number): Answer => ({ value, confidence, fellBack: false });
/**
 * An answer the provider gave and the floor replaced: it keeps `asked` and the confidence, which is how it is told from a refusal.
 * @param confidence the provider's confidence, which is under the floor
 * @param floor the floor that held the answer back
 */
const underFloor = (confidence: number, floor = 0.7): Answer =>
  ({ value: "no", confidence, fellBack: true, asked: "yes", reason: `yes at ${confidence}, under the floor ${floor}` });
const decision = (use: string, answers: Record<string, Answer>, { at = NOW - HOUR, id = "row-1" } = {}) =>
  ({ use, id, fields: ["title"], questions: Object.keys(answers), answers, via: "jev", fellBack: false, at });

test("the CLI prints the reading of a log file, takes `--since 24h` as the row spells it, and refuses a window it cannot read", () => {
  const dir = tmpDirForFile("provider-confidence-");
  const log = join(dir, "decisions");
  const recent = decision("model-routing", { score: underFloor(0.61) }, { at: Date.now() - HOUR });
  const old = decision("model-routing", { score: given(3, 0.99) }, { at: Date.now() - 3 * DAY });
  writeFileSync(log, `${[recent, old].map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  const run = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, "provider-confidence.ts"), ...args], { encoding: "utf8", env: { ...process.env, HOME: dir } });
  const day = run("--since", "24h", `--log=${log}`);
  assert.equal(day.status, 0, day.stderr);
  assert.match(day.stdout, /model-routing\s+score\s+1\s+1\s+100%/);
  const week = run("--since=7d", `--log=${log}`);
  assert.match(week.stdout, /model-routing\s+score\s+2\s+1\s+50%/);
  assert.equal(run(`--log=${join(dir, "absent")}`).stdout.includes("no provider decisions in the window"), true, "an absent log is the provider never asked");
  const bad = run("--since", "yesterday", `--log=${log}`);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /CANNOT ASK: --since takes a number and m, h or d/);
  const overflow = run(`--since=${"9".repeat(60)}d`, `--log=${log}`);
  assert.equal(overflow.status, 2, `an overflowing window is refused like any other bad one: ${overflow.stderr}`);
  assert.match(overflow.stderr, /CANNOT ASK: --since takes a number/);
  assert.equal(run("--since=100000000d", `--log=${log}`).status, 0, "the widest window the CLI takes still runs");
  assert.equal(run("--sinse", "24h", `--log=${log}`).status, 2, "an unknown flag is refused, not run on the default");
});
