import assert from "node:assert/strict";
import { test } from "node:test";

import { budgeted } from "./budgeted.ts";

const LAUNCH = { program: "/usr/bin/bwrap", args: ["--unshare-all"], cwd: "/work", env: {}, timeoutMs: 5 };

test("HEY-641: a program starts under budget run, which finds the board, while the program gets only its own environment", () => {
  const wrapped = budgeted({ toolRoot: "/tool", env: { PATH: "/bin", HOME: "/home/me", ATOMAUT_HOST: "/home/me/host.json", SECRET: "x" } });
  const sandbox = wrapped(LAUNCH);
  assert.equal(sandbox.program, process.execPath);
  assert.deepEqual(sandbox.args, ["/tool/src/bin.ts", "budget", "run", "--name=competition", "--", "/usr/bin/env", "-u", "ATOMAUT_HOST", "/usr/bin/bwrap", "--unshare-all"]);
  assert.deepEqual(sandbox.env, { PATH: "/bin", HOME: "/home/me", ATOMAUT_HOST: "/home/me/host.json" });
  const live = wrapped({ ...LAUNCH, env: { PATH: "/stand-ins", ATOMAUT_HOST: "/box/no-host.json" } });
  assert.deepEqual(live.args.slice(5, 7), ["/usr/bin/env", "ATOMAUT_HOST=/box/no-host.json"]);
  assert.equal(live.env.PATH, "/stand-ins");
  assert.equal(live.env.ATOMAUT_HOST, "/home/me/host.json");
  const unset = budgeted({ toolRoot: "/tool", env: {} })({ ...LAUNCH, env: { ATOMAUT_HOST: "/box/no-host.json" } });
  assert.equal(unset.env.ATOMAUT_HOST, undefined, "budget run finds the board as it would without the sandbox's stand-in");
  assert.ok(unset.args.includes("ATOMAUT_HOST=/box/no-host.json"));
});
