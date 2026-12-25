// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `atomaut start herdr` in a child against a HOME and a host file that do not exist, so it refuses before it reaches herdr or a service manager
/** `start herdr` through the real bin: an await that nothing settles is seen only in a process of its own. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const BIN = new URL("../../bin.ts", import.meta.url).pathname;

function agentOrg(arguments_: string[]) {
  const home = temporaryDirectory("service-cli-");
  const missingHost = join(home, "no-such-host.json");
  const result = spawnSync(process.execPath, [BIN, ...arguments_], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, ATOMAUT_HOST: missingHost }, timeout: 60_000 });
  return { ...result, missingHost };
}

test("atomaut start herdr, run through the real bin, refuses by name and does not end on an unsettled await", () => {
  const { status, stderr, missingHost } = agentOrg(["start", "herdr"]);
  assert.doesNotMatch(stderr, /unsettled/);
  assert.equal(status, 2, stderr);
  assert.ok(stderr.includes(missingHost), stderr);
});

test("atomaut start herdr --move reaches the same refusal, because the import of the move no longer waits on its own entry", () => {
  const { status, stderr, missingHost } = agentOrg(["start", "herdr", "--move"]);
  assert.doesNotMatch(stderr, /unsettled/);
  assert.equal(status, 2, stderr);
  assert.ok(stderr.includes(missingHost), stderr);
});
