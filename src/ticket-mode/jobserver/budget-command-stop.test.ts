/** HEY-610: what `budget run` does with its command's scope after an interrupt, and what it tells its command. The command and the user manager are stood in for, and no program is started. */
import assert from "node:assert/strict";
import { readlinkSync } from "node:fs";
import { test } from "node:test";

import { RUN_NAMESPACE_ENV } from "./budget-arguments.ts";
import { command } from "./budget-command.test.support.ts";
import type { Host } from "./budget-command.test.support.types.ts";
import { main } from "./budget-command.ts";
import type { CommandDependencies } from "./index.types.ts";
import { liveDependencies } from "./live-dependencies.ts";

const interrupted: CommandDependencies["run"] = async (_argv, _environment, how) => {
  await how?.stopRest?.();
  return 130;
};

/** What the user manager was told to kill by an interrupted run, on a host that makes `scopes` or none. */
async function killedOn({ scopes }: Host): Promise<(readonly string[])[]> {
  const calls: (readonly string[])[] = [];
  const made = await command({ scopes, systemctl: async (words) => {
    calls.push(words);
    return "";
  } });
  assert.equal(await main(["run", "--name=probe", "--", "true"], { ...made.deps, run: interrupted }), 130);
  return calls.filter(([verb]) => verb === "kill");
}

test("what an interrupt left in a command's scope is killed with the scope", async () => {
  const [kill, ...more] = await killedOn({ scopes: true });
  assert.deepEqual([kill.slice(0, 2), more], [["kill", "--signal=SIGKILL"], []]);
  assert.match(kill[2], /-cmd-.*\.scope$/);
});

test("a command with no scope has nothing more to kill", async () => {
  assert.deepEqual(await killedOn({ scopes: false }), []);
});

test("HEY-610: a command is told the pid namespace its budget run's pid is in, and none it inherited", async () => {
  const told: (string | undefined)[] = [];
  const run: CommandDependencies["run"] = async (_argv, environment) => {
    told.push(environment[RUN_NAMESPACE_ENV]);
    return 0;
  };
  const made = await command({ env: { [RUN_NAMESPACE_ENV]: "pid:[1]" } });
  await main(["run", "--name=probe", "--", "true"], { ...made.deps, run, pidNamespace: "pid:[7]" });
  await main(["run", "--name=probe", "--", "true"], { ...made.deps, run });
  assert.deepEqual(told, ["pid:[7]", undefined]);
});

test("HEY-610: this machine's budget run knows the pid namespace it is in", { skip: process.platform !== "linux" }, () => {
  assert.equal(liveDependencies({}).pidNamespace, readlinkSync("/proc/self/ns/pid"));
});
