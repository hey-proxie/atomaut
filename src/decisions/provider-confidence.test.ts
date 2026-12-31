/**
 * The fixture reads no network, no live log and no `gh`: the lines are written here, in the shape `decision-provider/decision-log-writing.ts`'s `logged` and `decision-provider/answers.ts`'s `settle` write them. The CLI runs with `HOME` set to the temporary directory, so the host declaration it reads is not the live one's.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { main } from "./provider-confidence-program.ts";
import { DAY, decision, given, HOUR, underFloor } from "./provider-confidence-program/decision-lines.test.support.ts";

test("the CLI prints the reading of a log file, takes `--since 24h` as the row spells it, and refuses a window it cannot read", async () => {
  const directory = temporaryDirectoryForFile("provider-confidence-");
  const log = join(directory, "decisions");
  const recent = decision("model-routing", { score: underFloor(0.61) }, { at: Date.now() - HOUR });
  const old = decision("model-routing", { score: given(3, 0.99) }, { at: Date.now() - 3 * DAY });
  writeFileSync(log, `${[recent, old].map((entry) => JSON.stringify(entry)).join("\n")}\n`);
  const run = (...arguments_: string[]) => inProcess(asProgram(new URL("provider-confidence.ts", import.meta.url), arguments_, () => exitCodeOf(main)), { HOME: directory });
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
