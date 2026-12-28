/** Test support: what `capture-command.test.ts` and its end-to-end file both use. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";

/** A folder, `root` or a new temporary one, laid out as a checkout: the capture command's source, and a `package.json` of `name`. */
export function checkoutFolder(name = "atomaut", root = temporaryDirectory("capture-checkout-")): string {
  mkdirSync(join(root, "src", "ticket-mode"), { recursive: true });
  writeFileSync(join(root, "src", "ticket-mode", "capture-command.ts"), "");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name }));
  return root;
}
