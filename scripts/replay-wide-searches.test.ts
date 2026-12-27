/**
 * The replay of recorded sessions through the wide-search rule (HEY-482), over a made-up folder of sessions.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../src/lib/temporary-fixture.ts";
import { searchRootsOf } from "../src/ticket-mode/wide-search/search-roots.ts";
import { replayed } from "./replay-wide-searches-program.ts";

const host = { roots: searchRootsOf({ clones: { web: "/u/kim/code/web" }, worktreeRoot: "/srv/trees", stateDir: "/u/kim/state" }, "/u/kim"), real: (path: string) => path };
const SINCE = Date.parse("2026-01-02T00:00:00Z");

const line = (timestamp: string, content: unknown): string => JSON.stringify({ timestamp, cwd: "/srv/trees/T-1/web", message: { content } });
const use = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_use", id, name, input });

function sessions(): string {
  const folder = temporaryDirectory("replay-wide-");
  mkdirSync(join(folder, "p", "s1", "subagents"), { recursive: true });
  const wide = use("a", "Bash", { command: "rg x /srv/trees" });
  writeFileSync(join(folder, "p", "s1.jsonl"), [
    line("2026-01-02T00:00:00Z", [wide, use("b", "Grep", { pattern: "x" }), use("c", "Read", { file_path: "/" }), { type: "text", id: "d", name: "Bash" }]),
    line("2026-01-01T23:59:59Z", [use("old", "Bash", { command: "find /" })]),
    line("2026-01-03T00:00:00Z", "only text"),
    "not json",
  ].join("\n"));
  writeFileSync(join(folder, "p", "s1", "subagents", "s2.jsonl"), line("2026-01-03T00:00:00Z", [wide, use("e", "Bash", { command: "du $X" })]));
  writeFileSync(join(folder, "p", "notes.txt"), line("2026-01-03T00:00:00Z", [use("f", "Bash", { command: "find /" })]));
  const stale = join(folder, "p", "stale.jsonl");
  writeFileSync(stale, line("2026-01-03T00:00:00Z", [use("g", "Bash", { command: "find /" })]));
  utimesSync(stale, new Date(0), new Date(0));
  return folder;
}

test("HEY-482: the replay counts each recorded call since the time once, and names each refusal's run, program and folder", async () => {
  const report = await replayed(sessions(), SINCE, host);
  const lines = report.split("\n");
  assert.equal(lines.length, 3, report);
  assert.match(lines[0], /^s[12] in \/srv\/trees\/T-1\/web: rg \/srv\/trees$/);
  assert.equal(lines[1], "read 2 Bash commands and 1 Grep and Glob calls; the rule refuses 1; 1 search roots could not be read from the text");
});

test("HEY-482: a folder of sessions that is not there replays nothing", async () => {
  const report = await replayed(join(temporaryDirectory("replay-none-"), "none"), SINCE, host);
  assert.equal(report, "read 0 Bash commands and 0 Grep and Glob calls; the rule refuses 0; 0 search roots could not be read from the text\n");
});
