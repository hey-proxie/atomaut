// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker and the clock are all injected; the only process spawned is `node`, to read the path a script runs from
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

/**
 * A tool directory with two version folders and a `current` link to the first, each holding a `src/bin.ts` that prints the path node runs it from. The `binNow` it returns is the `hook.bin` an instance started through the launcher gets (`server.ts`).
 */
function toolWithVersions() {
  const tool = join(temporaryDirectory("ticket-tool-"), "tool");
  for (const version of ["v0.273.0", "v0.280.0"]) {
    mkdirSync(join(tool, "versions", version, "src"), { recursive: true });
    writeFileSync(join(tool, "versions", version, "src", "bin.ts"), "console.log(import.meta.filename);\n");
  }
  const point = (version: string) => {
    rmSync(join(tool, "current"), { force: true });
    symlinkSync(join("versions", version), join(tool, "current"));
  };
  point("v0.273.0");
  const binNow = () => execFileSync(process.execPath, [join(tool, "current", "src", "bin.ts")], { encoding: "utf8" }).trim();
  return { tool, point, binNow };
}

test("A11-169: node run through `current` runs the version folder, so a hook written from it names that folder", () => {
  const { tool, point, binNow } = toolWithVersions();
  assert.equal(binNow(), realpathSync(join(tool, "versions", "v0.273.0", "src", "bin.ts")));
  point("v0.280.0");
  assert.equal(binNow(), realpathSync(join(tool, "versions", "v0.280.0", "src", "bin.ts")), "the link moved, and so did the path a new process runs from");
});
