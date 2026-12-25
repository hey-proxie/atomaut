// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the clock and the stack are injected; the one process started is this Node, running `sleep` under the installed ledger
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/tmp-fixture.ts";
import { HOLD_MS } from "./blocking-ledger.ts";

test("installed at start, the ledger times a spawn made through a named import a module took before it, as every module of the instance holds one", () => {
  const dir = temporaryDirectory("blocking-ledger-");
  const probe = join(dir, "probe.mjs");
  writeFileSync(probe, [
    "import { execFileSync } from \"node:child_process\";",
    `const { startHealth } = await import(${JSON.stringify(new URL("../health-route.ts", import.meta.url).href)});`,
    "const health = startHealth(\"probe\");",
    "const answered = execFileSync('sh', ['-c', 'sleep 0.3; echo slept'], { encoding: 'utf8' });",
    "process.stdout.write(JSON.stringify({ answered, health: health.view() }));",
    "",
  ].join("\n"));
  const run = spawnSync(process.execPath, [probe], { encoding: "utf8", timeout: 30_000 });
  assert.equal(run.status, 0, run.stderr);
  const { answered, health } = JSON.parse(run.stdout) as { answered: string; health: { blocking: { site: string; program: string; count: number; maxMs: number }[] } };
  assert.equal(answered, "slept\n", "the spawn answered what it always did");
  const site = health.blocking.find((entry) => entry.site.endsWith("probe.mjs:4"));
  assert.ok(site !== undefined, JSON.stringify(health.blocking));
  assert.equal(site.program, "sh");
  assert.equal(site.count, 1);
  assert.ok(site.maxMs >= HOLD_MS, `held ${site.maxMs} ms`);
  assert.match(run.stderr, /^probe: a synchronous sh held the loop \d+ ms, at .*probe\.mjs:4$/m);
});
