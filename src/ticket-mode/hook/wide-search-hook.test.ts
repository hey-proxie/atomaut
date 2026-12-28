/**
 * The ticket hook refuses a wide search before it starts (HEY-482), by the folders the board copied beside the outcome file.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main, toolVerdict } from "../hook.ts";
import { searchRootsOf } from "../wide-search/search-roots.ts";
import { SEARCH_ROOTS_FILE } from "../worker-files/worker-files.ts";

const settings = { clones: { web: "/u/kim/code/web" }, worktreeRoot: "/srv/trees", stateDir: "/u/kim/state/board" };

const call = (directory: string, [tool_name, tool_input]: readonly [string, Record<string, unknown>]) =>
  main(JSON.stringify({ tool_name, tool_input, cwd: "/srv/trees/T-1/web" }), ["pre-tool-use", directory]);

/** What a subagent's call carries besides a call of the run's own agent. */
const SUBAGENT = { agent_id: "a1", agent_type: "general-purpose" };

function assertRefusedForBoth(directory: string, [tool_name, tool_input]: readonly [string, Record<string, unknown>]): void {
  const own = { tool_name, tool_input, cwd: "/srv/trees/T-1/web" };
  for (const payload of [own, { ...own, ...SUBAGENT }]) assertRefused(directory, payload);
}

function assertRefused(directory: string, payload: Record<string, unknown>): void {
  const result = main(JSON.stringify(payload), ["pre-tool-use", directory]);
  assert.equal(result.code, 2, JSON.stringify(payload));
  assert.match(result.say.join("\n"), /would read everything under `\/srv\/trees`/);
}

function assertUnreadableSaid(copy: string): void {
  const unreadable = ticketFolderWith(copy);
  assert.equal(call(unreadable, ["Bash", { command: "find ~" }]).code, 2, copy);
  const said = call(unreadable, ["Bash", { command: "ls" }]).say.join("\n");
  assert.match(said, /could not read .*search-roots\.json, so only searches of the home folder and its caches are refused/, copy);
}

const CALLS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [["Bash", { command: "rg held /srv/trees" }], ["Grep", { pattern: "x", path: "/srv/trees" }], ["Glob", { pattern: "**/x", path: "/srv/trees" }]];

function ticketFolderWith(copy: string | undefined): string {
  const directory = temporaryDirectory("hook-search-roots-");
  if (copy !== undefined) writeFileSync(join(directory, SEARCH_ROOTS_FILE), copy);
  return directory;
}

test("HEY-482: the hook refuses a wide Bash, Grep or Glob call by the board's copy, a subagent's call included", () => {
  const directory = ticketFolderWith(JSON.stringify(searchRootsOf(settings, "/u/kim")));
  for (const made of CALLS) assertRefusedForBoth(directory, made);
  assert.equal(call(directory, ["Bash", { command: "rg held" }]).code, 0);
  assert.equal(call(directory, ["Bash", { command: "cd .. && rg held" }]).code, 0, "one ticket's folder");
});

test("HEY-482: with no copy the home folder and its caches are guarded silently, and a copy that cannot be read says so", () => {
  const missing = ticketFolderWith(undefined);
  const cache = join(homedir(), ".cache");
  assert.equal(call(missing, ["Bash", { command: `du -sh ${cache}` }]).code, 2);
  assert.equal(call(missing, ["Bash", { command: "find ~/.local/share" }]).code, 2);
  assert.equal(call(missing, ["Bash", { command: "rg held /srv/trees" }]).code, 0);
  assert.doesNotMatch(call(missing, ["Bash", { command: "ls" }]).say.join("\n"), /search-roots\.json/);
  for (const copy of ["not json", "{}", JSON.stringify({ guarded: [], siblings: [], clones: [] }), JSON.stringify({ home: "/u", guarded: [1], siblings: [], clones: [] })]) assertUnreadableSaid(copy);
});

test("HEY-482: a verdict asked for with no guarded folders refuses no search", () => {
  assert.equal(toolVerdict("Bash", { command: "find /" }).code, 0);
});
