// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the children, the browser, the ports and the pairing are stand-ins; the throwaway directory, host file and output are real, in temporary folders
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";

/** A folder, `root` or a new temporary one, laid out as a checkout: the capture command's source, and a `package.json` of `name`. */
function checkoutFolder(name = "atomaut", root = tmpDir("capture-checkout-")): string {
  mkdirSync(join(root, "src", "ticket-mode"), { recursive: true });
  writeFileSync(join(root, "src", "ticket-mode", "capture-command.ts"), "");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name }));
  return root;
}

test("HEY-349: the real command, run from inside another checkout, exits 1 and names both checkouts", () => {
  const bin = fileURLToPath(new URL("../bin.ts", import.meta.url));
  const working = checkoutFolder();
  const said = spawnSync(process.execPath, [bin, "ticket:capture", "/settings"], { cwd: working, encoding: "utf8" });
  assert.equal(said.status, 1, said.stderr);
  assert.ok(said.stderr.includes(`this would capture ${fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "")}, not ${working}`), said.stderr);
  assert.equal(said.stdout, "");
});
