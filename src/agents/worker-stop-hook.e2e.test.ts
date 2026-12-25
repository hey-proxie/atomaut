// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh`, `herdr` or `git` is run: the pull requests, the session and the tracker list are seams, the row the bound declares on is the fake code host's, and the only files written are a temporary state directory's a11ign#4957 cause 4: a claimed worker that ends its turn with no open pull request and no declaration is REFUSED the stop, by name, twice at most (agent-org#853).
/**
 * The project this file runs against is a recorded one, so the host file is set before the hook is imported: the hook's imports read the project's declaration when they are imported,
 * and with no host file that is wherever the suite happens to be run from. The fake code host is imported after the host file is named, as the hook is. Each pull request is stamped
 * with the repository it was listed from, since a bare `#<row>` in a body names that repository.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
const { main } = await import("./worker-stop-hook.ts");

const SCRATCH = mkdtempSync(join(tmpdir(), "worker-stop-hook-project-"));
test.after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

test("the program itself, run as the hook is: stop_hook_active ends in exit 0 and says nothing, and a payload that is not JSON exits 0 and says why", async () => {
  const program = fileURLToPath(new URL("./worker-stop-hook.ts", import.meta.url));
  const run = (input: string) => spawnSync(process.execPath, [program], { input, encoding: "utf8", env: { PATH: process.env.PATH ?? "", ATOMAUT_HOST: HOST_FILE } });
  const continuing = await main(JSON.stringify({ stop_hook_active: true }), [], { env: { PATH: process.env.PATH ?? "", ATOMAUT_HOST: HOST_FILE } });
  assert.deepEqual([continuing.code, continuing.say], [0, []]);
  const garbled = run("not json");
  assert.equal(garbled.status, 0);
  assert.match(garbled.stderr, /ALLOWED/);
});
