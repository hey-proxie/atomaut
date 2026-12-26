// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the command's entry is called in this process and refuses before it reads a host
/** HEY-267: `atomaut state:path <entry>` is how a process outside atomaut learns where a state entry is, so it answers from the host file the services use, from any directory. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "./state-path-command.ts";

const USAGE_EXIT = 2;

test("HEY-267: state:path refuses anything but one relative entry", async () => {
  for (const arguments_ of [[], ["lab-jobs", "events"], [""], ["/etc/passwd"], ["../lab-jobs"], ["lab-jobs/../.."], ["--help"], ["-x"], ["lab-jobs", "--json"]]) await assertUsage(arguments_);
});

/**
 * `args` is refused with the usage and no path.
 * @param arguments_ the arguments the run is given
 */
async function assertUsage(arguments_: string[]) {
  const run = await inProcess(() => main(arguments_));
  assert.deepEqual([run.status, run.stdout], [USAGE_EXIT, ""], `${JSON.stringify(arguments_)}: ${run.stderr}`);
  assert.match(run.stderr, /usage: atomaut state:path <entry>/);
}

test("HEY-267: state:path run as a program exits 2 with the usage and prints no path", async () => {
  await assertUsage(["../lab-jobs"]);
});
