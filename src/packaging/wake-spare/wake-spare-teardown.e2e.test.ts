// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH; nothing imported reaches the real one
/**
 * #2323, THE TICK AS A PROCESS: `work-tick` calls the teardown on a quiet gate. The teardown's decisions are unit-tested in `wake-spare-teardown.test.ts`; the `wake` entry and the real `git` are in
 * `wake-spare-teardown-process.e2e.test.ts`, a file of their own because the two together start more programs than a file may.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSpareCycles, sparePathsFrom } from "../../wake/session-endings.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import type { TemporaryDirectoryBody } from "../index.types.ts";

/** The mode of the stub commands: the tick invokes `herdr` and `gh` as commands, so the stubs have to be runnable. */
const STUB_MODE = 0o755;
const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);

/**
 * Runs `body` in a new temporary folder, which is removed after it, even when `body` throws.
 * @param prefix the start of the folder's name
 * @param body what runs in the folder
 * @param body.directory the folder's path
 */
function inTemporaryDirectory(prefix: string, body: TemporaryDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * `work-tick`'s own hands, run as a process: it must call the teardown on a quiet gate, which `wake` never runs on.
 * An injected seam is what a deleted call goes around, so the wiring is tested here with `PROCESS_HANDS`: the roster, the tidying and the exit are the tick's own.
 * Only the gate and the steps before it are answered, because a whole gate starts more programs than a file may.
 */
const TICK = new URL("../../work-tick-program.ts", import.meta.url).href;
const QUIET_TICK = `
import { newRun, PROCESS_HANDS, tickFrom } from ${JSON.stringify(TICK)};
const [ledger] = process.argv.slice(2);
const answered = { versionLine: () => "atomaut", seats: () => [], chairmanPath: () => [], snapshot: () => "", gate: () => ({ status: 0, stdout: "", stderr: "" }) };
tickFrom(newRun(ledger, ["wake.ts"], { ...PROCESS_HANDS, ...answered }), ledger);
`;

/**
 * A `herdr` that lists one idle spare and logs its calls to `log`, and a `gh` that says it holds no row and its row is closed, both in `directory`.
 * @param directory the folder the stubs are written in
 * @param log the file `herdr` appends each call to
 */
function writeFinishedSpareStubs(directory: string, log: string): void {
  writeFileSync(join(directory, "herdr"), "#!/bin/sh\necho \"$*\" >> " + log + "\ncase \"$*\" in\n  *'workspace list') printf '%s' "
    + `'{"result":{"workspaces":[{"label":"worker-4","workspace_id":"wD","agent_status":"idle"}]}}'`
    + " ;;\n  *) : ;;\nesac\n");
  writeFileSync(join(directory, "gh"), "#!/bin/sh\ncase \"$*\" in\n  \"issue list\"*) printf '%s' '[]' ;;\n"
    + "  \"api graphql\"*\"label=\"*) printf '%s' '{\"data\":{\"repository\":{\"issues\":{\"pageInfo\":{\"hasNextPage\":false,\"endCursor\":null},\"nodes\":[]}}}}' ;;\n"
    + "  \"issue view\"*) printf '%s' '{\"state\":\"CLOSED\"}' ;;\n  *) exit 1 ;;\nesac\n");
  chmodSync(join(directory, "herdr"), STUB_MODE);
  chmodSync(join(directory, "gh"), STUB_MODE);
}

/**
 * One quiet tick on `ledger`, with the stubs of `directory` first on `PATH`, outside any systemd unit.
 * @param directory the folder of the stubs, which is also the tick's home
 * @param ledger the wake ledger
 */
function quietTick(directory: string, ledger: string) {
  const script = join(directory, "quiet-tick.mjs");
  writeFileSync(script, QUIET_TICK);
  return spawnSync(process.execPath, [script, ledger], { encoding: "utf8",
    env: { ...process.env, INVOCATION_ID: undefined, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}`, A11Y_HOST_LOAD: "0", GH_CONFIG_DIR: "" } });
}

test("#2323 THE TICK: a QUIET gate still ends a finished spare -- work-tick calls the teardown, not just wake", () => {
  inTemporaryDirectory("wake-tick-spare-", (directory) => {
    const ledger = join(directory, "wake-ledger");
    const log = join(directory, "herdr-calls");
    writeFinishedSpareStubs(directory, log);
    writeFileSync(sparePathsFrom(ledger).registry, JSON.stringify({ "worker-4": { spawnedAt: T0, rows: [4242424] } }));
    const ran = quietTick(directory, ledger);

    assert.match(readFileSync(log, "utf8"), /workspace close wD/, `the tick closed the finished spare; got ${ran.stderr}`);
    assert.match(ran.stderr, /ENDED worker-4 \(#4242424, clean\)/);
    const [line] = readSpareCycles(sparePathsFrom(ledger).cycles);
    assert.deepEqual([line.role, line.row, line.clean], ["worker-4", 4242424, true]);
  });
});
