import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";

import { forgetActivation } from "../plugins/active.ts";

afterEach(() => forgetActivation());

const SCRATCH = mkdtempSync(join(tmpdir(), "board-truth-tick-"));

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

/** Any call the tick makes through `gh`, whatever seam makes it, is logged here: the recording `gh` is first on PATH and fails every call. */
const GH_LOG = join(SCRATCH, "gh-calls.log");

writeFileSync(join(SCRATCH, "gh"), `#!/bin/sh\necho "$@" >> "${GH_LOG}"\nexit 1\n`);

chmodSync(join(SCRATCH, "gh"), 0o755);

process.env.PATH = `${SCRATCH}:${process.env.PATH}`;

test("no test above reached a remote: the recording gh was never called", () => {
  assert.equal(existsSync(GH_LOG) ? readFileSync(GH_LOG, "utf8") : "", "");
  assert.throws(() => execFileSync("sh", ["-c", "gh positive-control"], { stdio: "ignore" }), "resolved through PATH by the shell, so the test spawns no `gh` itself");
  assert.match(readFileSync(GH_LOG, "utf8"), /positive-control/, "the control: a call that IS made is logged, so the empty log above was a reading");
});
