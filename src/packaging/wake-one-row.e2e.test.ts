// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH; nothing reaches the real one
/**
 * The `wake` entry as a process, once: an idle spare with a recorded row is skipped, and the row's own address is claimed after its leftover entry is gone.
 * It runs as a process because an injected seam is exactly what a deleted call goes around; the other shapes are `wake-one-row.test.ts`'s, in process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PRIMARY_CHECKOUT } from "../wake/fyi-queue.ts";
import { readSpareCycles, sparePathsFrom } from "../wake/session-endings.ts";
import { STUB_STARTED_PANE } from "./started-pane.ts";
import { hostFileWithoutStateDirectory } from "../lib/undeclared-host-fixture.ts";

const STUB_MODE = 0o755;
const WAKE_ENTRY = fileURLToPath(new URL("../wake.ts", import.meta.url));
const ROW_ORDER = {
  session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2407",
  prompt: "Ready row #2407 is unclaimed. Claim it with `--session=<you>`.",
};

/**
 * Runs the wake entry as a process, with stubs on PATH answering herdr, gh, git and the claim (as #2323/#2405's do).
 * It runs as a process because an injected seam is exactly what a deleted call goes around.
 * The claim runs before the pane exists, so a leftover registry entry under its address would refuse the first claim of the next instance.
 * The lowest free address is chosen every tick, so nothing would ever spawn again.
 * @param registry the registry file to write before the tick, or null to write none
 * @param listed the herdr workspace entries, as JSON text, that the workspace list returns
 */
function tickWith(registry: Record<string, unknown> | null, listed: string) {
  const dir = mkdtempSync(join(tmpdir(), "wake-one-row-"));
  try {
    return runTickIn(dir, registry, listed);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runTickIn(dir: string, registry: Record<string, unknown> | null, listed: string) {
  const ledger = join(dir, "wake-ledger");
  mkdirSync(join(dir, "repos", basename(PRIMARY_CHECKOUT)), { recursive: true });
  const seen = join(dir, "registry-at-claim");
  writeFileSync(join(dir, "herdr"), `#!/bin/sh\ncase "$*" in\n  *'workspace list') printf '%s' '{"result":{"workspaces":[${listed}]}}' ;;\n`
    + "  *'workspace create'*) printf '%s' '{\"result\":{\"root_pane\":{\"pane_id\":\"wB:p1\"},\"workspace\":{\"workspace_id\":\"wB\"}}}' ;;\n"
    + STUB_STARTED_PANE
    + "  *) : ;;\nesac\n");
  writeFileSync(join(dir, "gh"), "#!/bin/sh\nprintf '%s' '[]'\n");
  writeFileSync(join(dir, "git"), "#!/bin/sh\ncase \"$1\" in\n  worktree) mkdir -p \"$4\" ;;\n  *) : ;;\nesac\n");
  writeFileSync(join(dir, "node"), `#!/bin/sh\ncat '${sparePathsFrom(ledger).registry}' >> '${seen}' 2>/dev/null\nmkdir -p ../wt-2407\necho 'STARTED -- #2407 fixture'\n`);
  for (const name of ["herdr", "gh", "git", "node"]) chmodSync(join(dir, name), STUB_MODE);
  if (registry !== null) writeFileSync(sparePathsFrom(ledger).registry, `${JSON.stringify(registry)}\n`);
  const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`, `--worktrees-dir=${join(dir, "repos")}`], {
    input: `${JSON.stringify(ROW_ORDER)}\n`, encoding: "utf8",
    env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${dir}:${process.env.PATH ?? ""}`, A11Y_HOST_LOAD: "0" } });
  const read = (path: string) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
  return { ran, atClaim: read(seen), cycles: readSpareCycles(sparePathsFrom(ledger).cycles),
    registry: JSON.parse(read(sparePathsFrom(ledger).registry) || "{}") as Record<string, { rows: number[] }> };
}
test("#2407 the entry, run once: an idle spare's leftover row entry is settled before the claim and the row's own address is started", () => {
  const ran = tickWith({ "worker-2407": { spawnedAt: 1, rows: [2378] } }, '{"label":"worker-4","workspace_id":"wD","agent_status":"idle"}');
  assert.match(ran.ran.stdout, /WOKE worker-2407 <- engineers\/ready-row-unclaimed\/2407 \(STARTED/, ran.ran.stderr);
  assert.ok(!ran.atClaim.includes("2378"), `the claim saw a registry still naming the dead instance's row: ${ran.atClaim}`);
  assert.equal(ran.cycles.length, 1);
  assert.deepEqual(ran.registry["worker-2407"].rows, []);
});
