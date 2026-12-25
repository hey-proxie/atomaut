// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a stand-in process, and one `node` child that runs a fixture file written to a temporary directory
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

test("a real process whose body never settles exits 13, as Node does, and names the command on stderr", () => {
  const directory = temporaryDirectory("command-exit-");
  const fixture = join(directory, "never.ts");
  const wrapper = new URL("./command-exit.ts", import.meta.url).href;
  writeFileSync(fixture, `import { runCommand } from ${JSON.stringify(wrapper)};\nawait runCommand("fixture", () => new Promise<number>(() => {}));\n`);
  const result = spawnSync(process.execPath, [fixture], { encoding: "utf8" });
  assert.equal(result.status, 13);
  assert.match(result.stderr, /atomaut fixture: ended before it finished/);
});
