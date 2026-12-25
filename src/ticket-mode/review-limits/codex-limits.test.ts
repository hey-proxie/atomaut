// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads files in a temporary folder
/** HEY-397: what Codex's session files say of its limits. The fixtures are cut from real sessions, with only `timestamp` and `rate_limits` kept; `over-the-limit.jsonl` is `under-the-limit.jsonl` with the weekly use raised to 98. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { codexSessionsDirectoryOf, readCodexLimits } from "./codex-limits.ts";
import type { ReadLimits } from "./codex-limits.types.ts";

const fixture = (name: string): URL => new URL(`./fixtures/${name}.jsonl`, import.meta.url);

/** A sessions folder holding each of `files`, a `[day, name]` fixture, as one session file. */
function sessions(...files: readonly (readonly [day: string, name: string])[]): string {
  const directory = temporaryDirectory("codex-sessions-");
  for (const [day, name] of files) {
    mkdirSync(join(directory, day), { recursive: true });
    copyFileSync(fixture(name), join(directory, day, `rollout-${name}.jsonl`));
  }
  return directory;
}

const read = async (directory: string): Promise<ReadLimits> => {
  const limits = await readCodexLimits(directory);
  assert.equal(limits.kind, "read");
  return limits as ReadLimits;
};

test("under the limit: both windows, their resets in milliseconds, and when the record was written", async () => {
  assert.deepEqual(await read(sessions(["2026/12/25", "under-the-limit"])), {
    kind: "read", at: Date.parse("2026-12-25T01:37:35.063Z"), fiveHour: { usedPercent: 23, resetsAt: 1798168758000 }, week: { usedPercent: 79, resetsAt: 1798322557000 },
  });
});

test("over the limit: the weekly window reads as it was written", async () => {
  const reading = await read(sessions(["2026/12/25", "over-the-limit"]));
  assert.equal(reading.week.usedPercent, 98);
});

test("the newest record wins by its own timestamp, across day folders", async () => {
  const newestWins = await read(sessions(["2026/12/25", "under-the-limit"], ["2026/12/22", "old"]));
  assert.equal(newestWins.week.usedPercent, 79);
  const oldFile = await read(sessions(["2026/12/22", "old"]));
  assert.equal(oldFile.at, Date.parse("2026-12-22T00:24:07.380Z"), "an old file still reads, and says when it was written");
  const olderNewerFolder = await read(sessions(["2026/12/26", "old"], ["2026/12/25", "under-the-limit"]));
  assert.equal(olderNewerFolder.week.usedPercent, 79, "a newer day folder holding an older record does not win");
});

test("a half-written last line is skipped", async () => {
  const directory = sessions(["2026/12/25", "under-the-limit"]);
  appendFileSync(join(directory, "2026/12/25", "rollout-under-the-limit.jsonl"), '{"timestamp":"2026-12-25T02:00:00Z","payload":{"rate_limits":{"prim');
  const reading = await read(directory);
  assert.equal(reading.week.usedPercent, 79);
});

test("a record of another limit than the plan's is not the reading", async () => {
  const directory = sessions(["2026/12/25", "under-the-limit"]);
  appendFileSync(join(directory, "2026/12/25", "rollout-under-the-limit.jsonl"), '{"timestamp":"2026-12-25T02:00:00Z","payload":{"rate_limits":{"limit_id":"codex_other","primary":{"used_percent":100,"resets_at":1},"secondary":{"used_percent":100,"resets_at":1}}}}\n');
  const reading = await read(directory);
  assert.equal(reading.week.usedPercent, 79);
});

test("missing: no folder, or no record of the limits", async () => {
  const noFolder = join(temporaryDirectory("codex-none-"), "sessions");
  assert.deepEqual(await readCodexLimits(noFolder), { kind: "missing" });
  const directory = sessions();
  mkdirSync(join(directory, "2026/12/25"), { recursive: true });
  writeFileSync(join(directory, "2026/12/25", "rollout-empty.jsonl"), '{"timestamp":"2026-12-25T02:00:00Z","payload":{"rate_limits":null}}\n');
  assert.deepEqual(await readCodexLimits(directory), { kind: "missing" });
});

test("unreadable: a record without both windows, or a folder that cannot be listed, says why", async () => {
  const directory = sessions();
  mkdirSync(join(directory, "2026/12/25"), { recursive: true });
  writeFileSync(join(directory, "2026/12/25", "rollout-odd.jsonl"), '{"timestamp":"2026-12-25T02:00:00Z","payload":{"rate_limits":{"primary":{"used_percent":1}}}}\n');
  assert.match(JSON.stringify(await readCodexLimits(directory)), /"unreadable".*both windows/);
  const file = join(temporaryDirectory("codex-file-"), "sessions");
  writeFileSync(file, "not a folder");
  assert.match(JSON.stringify(await readCodexLimits(file)), /"unreadable".*ENOTDIR/);
});

test("the sessions folder is CODEX_HOME's, else the home's", () => {
  assert.equal(codexSessionsDirectoryOf({ CODEX_HOME: "/c", HOME: "/h" }), "/c/sessions");
  assert.equal(codexSessionsDirectoryOf({ HOME: "/h" }), "/h/.codex/sessions");
});
