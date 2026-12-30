// @ts-check
/** HEY-294: why a command stopped for memory was stopped */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { command,GB } from "../budget-command.test.support.ts";
import { main } from "../budget-command.ts";

test("HEY-294: a command that ends with 137 past its cap is told why, and keeps its exit code", async () => {
  const shown = `ActiveState=failed\nResult=oom-kill\nMemoryPeak=${4 * GB}\nMemoryMax=${4 * GB}\n`;
  const { deps, err } = await command({ exit: 137, systemctl: async (commandArguments) => (commandArguments[0] === "show" ? shown : "") });
  assert.equal(await main(["run", "--name=probe", "--jobs=2", "--memory=2G", "--", "make"], deps), 137);
  assert.match(present(err.at(-1), "the last error line of the run"), /^budget: probe was stopped: it grew past 4\.0 GB \(2\.0 GB leased and 2\.0 GB of headroom\)/);
});
