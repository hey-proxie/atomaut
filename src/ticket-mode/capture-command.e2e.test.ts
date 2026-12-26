// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the children, the browser, the ports and the pairing are stand-ins; the throwaway directory, host file and output are real, in temporary folders
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkoutFolder } from "./capture-command.test.support.ts";

test("HEY-349: the real command, run from inside another checkout, exits 1 and names both checkouts", () => {
  const bin = fileURLToPath(new URL("../bin.ts", import.meta.url));
  const working = checkoutFolder();
  const said = spawnSync(process.execPath, [bin, "ticket:capture", "/settings"], { cwd: working, encoding: "utf8" });
  assert.equal(said.status, 1, said.stderr);
  const repository = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
  assert.ok(said.stderr.includes(`this would capture ${repository}, not ${working}`), said.stderr);
  assert.equal(said.stdout, "");
});
