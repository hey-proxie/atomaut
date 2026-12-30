// @ts-check
/** The hosts and figures that the tests of `atomaut budget` share. */
import { JOBS_ENV, RUN_ENV, SHARE_ENV } from "../budget-arguments.ts";
import { command,GB } from "../budget-command.test.support.ts";
import type { Host } from "../budget-command.test.support.types.ts";
import { main } from "../budget-command.ts";
import type { CappedOptions, Made } from "../budget-command.types.ts";
import type { CommandDependencies } from "../index.types.ts";
import { NOT_ANSWERING } from "../share/budget-share.ts";

export const LOCAL = new RegExp(String.raw`^budget: ${NOT_ANSWERING} \(.+\)$`);

/** A `systemctl` over a scope capped at `cap`, which puts each change into `said` and ends it as `onRaise` does. */
export function capped({ cap, said, onRaise }: CappedOptions): CommandDependencies["systemctl"] {
  return async (commandArguments) => {
    if (commandArguments[0] === "show") return `MemoryMax=${cap}\n`;
    said.push(commandArguments.join(" "));
    onRaise();
    return "";
  };
}

/** A command whose host is busy, with a fixed lease of 6 beside it, so an elastic run of it starts with 3. */
export async function onBusyHost() {
  const made = await command();
  made.world.state = { state: "busy", why: "load", quiet: 0 };
  made.desk.acquire({ pid: 2, name: "other", jobs: 6 }, () => {});
  return made;
}

/** Turn the host of `made` calm, free of the fixed lease, for a minute. */
export function calmDown(made: Made): void {
  made.desk.release("lease-1");
  Object.assign(made.world, { state: { state: "calm", why: "", quiet: 0 } });
  made.desk.sweep();
  Object.assign(made.world, { now: made.world.now + 60_000 });
}

export const SHORT = { jobs: 0, memoryBytes: 0, state: "calm", reason: "waits for memory: the host is short", short: true } as const;
const TOLD = JSON.stringify({ pid: 1, name: "replay", at: 0, startedJobs: 3, perJobBytes: GB });
export const UNDER = { [RUN_ENV]: "1:replay", [JOBS_ENV]: "3", [SHARE_ENV]: TOLD };
export const BUS = "DBUS_SESSION_BUS_ADDRESS";
export const OWN_BUS = "unix:path=/run/user/7/bus";

/** Run `make` on the host `over` describes, and answer the command as it was started, and what was said. */
export async function ranOn(over: Host) {
  const made = await command(over);
  await main(["run", "--name=suite", "--", "make"], made.deps);
  return { argv: made.ran[0].argv, env: made.ran[0].env, err: made.err };
}

/** A command whose process 2 holds 8 of the 12 cores a lease can take, so 4 are free. */
export async function withFourFree() {
  const made = await command();
  made.desk.acquire({ pid: 2, name: "other", jobs: 8 }, () => {});
  return made;
}

/** Three peaks of 4 to 5 GB that 8 jobs made of the command `hey436`. */
export const BOOKED_PEAKS = { "cmd:hey436": [4, 5, 4].map((gigabytes, at) => ({ memoryBytes: gigabytes * GB, cores: 4, at, jobs: 8 })) };

export const HEY436 = ["--name=hey436", "--jobs=8", "--memory=16G"];
