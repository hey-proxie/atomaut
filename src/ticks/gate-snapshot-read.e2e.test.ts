// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the reader reads files the gate wrote; the one CLI test puts a `gh` on PATH that records any call, and no account or network is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { GATE_VALIDATORS_DIR } from "../gh/gh-conditional.ts";
import { inProcess } from "../lib/in-process-command.test.support.ts";
import { main } from "./gate-snapshot-read.ts";

const READER = fileURLToPath(new URL("./gate-snapshot-read.ts", import.meta.url));
const REPO = "a11ign/agent-org";
const NOW = Date.parse("2026-10-15T20:10:00Z");

/** A state directory the gate wrote: the open list (read whole 4 min 12 s before NOW) and the kept open rows (read 30 s before NOW). */
const gateState = () => {
  const state = tmpDir("gate-snapshot-read-state-");
  writeFileSync(join(state, "open-prs-memory.json"), JSON.stringify({ version: 1, repos: { [REPO]: { readAtMs: NOW - 252_000, prs: [{ number: 1520, title: "Manager reads", headRefOid: "abc" }, { number: 1514, title: "Guard the item-list" }] } } }));
  mkdirSync(join(state, GATE_VALIDATORS_DIR));
  writeFileSync(join(state, GATE_VALIDATORS_DIR, "kept-reads.json"), JSON.stringify({ [REPO]: { rows: { signature: "s", readAt: NOW - 30_000, rows: [{ number: 1517, title: "A manager re-reads" }] } } }));
  return state;
};

test("(f) the command runs with no gh call: a gh on PATH that records a call is never reached", async () => {
  const state = gateState();
  const bin = tmpDir("gate-snapshot-read-bin-");
  const calls = join(bin, "calls");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho called >> "${calls}"\nexit 9\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const run = (args: string[]) => inProcess(() => main(args, { root: state }), { PATH: `${bin}:${process.env.PATH}` }, state);

  const prs = await run(["prs", "--repo", REPO, "--state", state]);
  assert.equal(prs.status, 0, prs.stderr);
  assert.match(prs.stdout, /ago, 2 item\(s\)/);
  assert.match(prs.stdout, /#1520 Manager reads/);
  assert.equal((await run(["rows", "--repo", REPO, "--state", state])).status, 0);
  assert.equal(existsSync(calls), false, "the reader made no gh call");
});

test("run as a program, a snapshot it cannot read ends it with exit 1, its reason on stderr", () => {
  const missing = spawnSync(process.execPath, [READER, "prs", "--repo", REPO, "--state", tmpDir("gate-snapshot-read-none-")], { encoding: "utf8" });
  assert.deepEqual([missing.status, missing.stdout], [1, ""]);
  assert.match(missing.stderr, /no snapshot \(missing: no memory file\)/);
});
