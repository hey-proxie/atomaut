// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the reader reads files the gate wrote; the one CLI test puts a `gh` on PATH that records any call, and no account or network is touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "./gate-snapshot-read-program.ts";
import { REPO, gateState } from "./gate-snapshot-read.test.support.ts";

const READER = fileURLToPath(new URL("./gate-snapshot-read.ts", import.meta.url));

test("(f) the command runs with no gh call: a gh on PATH that records a call is never reached", async () => {
  const state = gateState();
  const bin = temporaryDirectory("gate-snapshot-read-bin-");
  const calls = join(bin, "calls");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho called >> "${calls}"\nexit 9\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const run = (commandArguments: string[]) => inProcess(() => main(commandArguments, { root: state }), { PATH: `${bin}:${process.env.PATH}` }, state);

  const prs = await run(["prs", "--repo", REPO, "--state", state]);
  assert.equal(prs.status, 0, prs.stderr);
  assert.match(prs.stdout, /ago, 2 item\(s\)/);
  assert.match(prs.stdout, /#1520 Manager reads/);
  const rowsRun = await run(["rows", "--repo", REPO, "--state", state]);
  assert.equal(rowsRun.status, 0);
  assert.equal(existsSync(calls), false, "the reader made no gh call");
});

test("run as a program, a snapshot it cannot read ends it with exit 1, its reason on stderr", () => {
  const missing = spawnSync(process.execPath, [READER, "prs", "--repo", REPO, "--state", temporaryDirectory("gate-snapshot-read-none-")], { encoding: "utf8" });
  assert.deepEqual([missing.status, missing.stdout], [1, ""]);
  assert.match(missing.stderr, /no snapshot \(missing: no memory file\)/);
});
