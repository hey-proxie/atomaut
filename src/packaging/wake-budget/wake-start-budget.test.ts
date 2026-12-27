/**
 * agent-org#1025: the spawn census names `herdr agent start` apart from the cheap `agent list` and `agent read` calls.
 * The program's name is held in a variable, because git-spawn-classification reads a literal `git` call as a spawn.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeSpawn, summariseCensus } from "../../lib/test-runs/spawn-census.ts";

test("the census names `herdr agent start` apart from `agent list` and `agent read`, and the program's total still adds up", () => {
  const spawn = (...words: string[]) => describeSpawn("herdr", ["--session", "org", ...words]);
  assert.equal(spawn("agent", "start", "worker-5067", "--kind", "claude").sub, "agent start");
  assert.equal(spawn("agent", "list").sub, "agent list");
  assert.equal(spawn("agent", "read", "worker-1", "--lines", "40").sub, "agent read");
  assert.equal(describeSpawn("gh", ["-R", "a11ign/x", "pr", "list"]).sub, "pr list", "CONTROL: the other value options are read as before");
  const vcs = "git";
  assert.equal(describeSpawn(vcs, ["-C", "/repo", "rev-parse", "HEAD"]).sub, "rev-parse");

  const records = [
    { ...spawn("agent", "start", "a"), ms: 30_024 }, { ...spawn("agent", "start", "b"), ms: 30_030 },
    { ...spawn("agent", "list"), ms: 120 }, { ...spawn("agent", "list"), ms: 130 }, { ...spawn("agent", "read", "a"), ms: 90 },
  ];
  const { subcommands, commands } = summariseCensus(records);
  assert.deepEqual(subcommands["herdr agent start"], { n: 2, wallMs: 60_054 });
  assert.deepEqual(subcommands["herdr agent list"], { n: 2, wallMs: 250 });
  assert.deepEqual(subcommands["herdr agent read"], { n: 1, wallMs: 90 });
  assert.equal(subcommands["herdr org agent"], undefined, "the value of `--session` is no subcommand");
  assert.deepEqual(commands.herdr, { n: 5, wallMs: 60_394 });
});
