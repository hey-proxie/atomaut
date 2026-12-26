// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` and `herdr` here is a stub on PATH; nothing reaches GitHub
/** The one real start of the wake tick: a copy whose roster drains the engineer, which `wake.ts` reads from its project checkout with no seam, reading a real standard input. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { copyToolAndProject, importClosure } from "../tool-copy/copied-tool-fixture.ts";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import type { SessionsFile, WakeCopy } from "./work-tick.e2e.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ROW_ORDER, WAKE_ENTRY, STUB_MODE, herdrStub } from "./stand-ins-fixture.ts";

const SESSIONS_JSON = ".agent-org/roles/sessions.json";

/** One tick over a queue of one row order, with no cycle ledger, run by a copy whose roster marks the engineer drained. */
function runDrainedTick() {
  const directory = temporaryDirectory("wake-pool-");
  const ledger = join(directory, "wake-ledger");
  writeFileSync(join(directory, "herdr"), herdrStub("idle").replace("product-manager", "worker-judge"), { mode: STUB_MODE });
  writeFileSync(join(directory, "gh"), "#!/bin/sh\nexit 1\n", { mode: STUB_MODE });
  chmodSync(join(directory, "herdr"), STUB_MODE);
  chmodSync(join(directory, "gh"), STUB_MODE);
  const { entry, env: copyEnvironment } = copyWakeWithDrainedRoster(join(directory, "checkout"));
  const ran = spawnSync(process.execPath, [entry, `--ledger=${ledger}`, "--roster=worker-judge"], {
    input: `${JSON.stringify({ ...ROW_ORDER, session: "engineers" })}\n`, encoding: "utf8",
    env: { ...process.env, ATOMAUT_HOST: hostFileWithoutStateDirectory(), ...copyEnvironment, HOME: directory, PATH: `${directory}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" },
  });
  return { ran, written: readLedgerOrEmpty(ledger), cycles: sparePathsFrom(ledger).cycles };
}

function readLedgerOrEmpty(ledger: string): string {
  try {
    return readFileSync(ledger, "utf8");
  } catch {
    return "";
  }
}

/**
 * Copies `wake.ts` and its local-import closure under `copyRoot`, with a `sessions.json` that marks `worker-judge` drained. The real file marks nobody, and `wake.ts` reads the roster from the project checkout with no seam, so the drain's wiring can only be driven as a process against a copy whose project is the copy. Returns the copied entry and the environment that points it at the copy.
 * @param copyRoot the directory the copy is written under
 */
function copyWakeWithDrainedRoster(copyRoot: string): WakeCopy {
  const copy = copyToolAndProject(WAKE_ENTRY, importClosure(WAKE_ENTRY), copyRoot);
  const sessions = JSON.parse(readFileSync(join(HOME_CHECKOUT, SESSIONS_JSON), "utf8")) as SessionsFile;
  const standing = ["worker-capture", "worker-judge", "worker-tooling"]
    .map((name) => ({ name, role: "engineer", drain: true, brief: ".agent-org/roles/engineer.md" }));
  sessions.live.splice(sessions.live.findIndex((session) => session.family !== undefined), 0, ...standing);
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  writeFileSync(join(copyRoot, SESSIONS_JSON), JSON.stringify(sessions));
  return copy;
}

test("#2324: THE TICK with the drain in force (no ledger line) refuses a standing engineer, and says it is drained", () => {
  const { ran, written } = runDrainedTick();
  assert.match(ran.stderr, /UNDELIVERED engineers\/ready-row-unclaimed\/2131: no engineer is idle and allowed to claim \(worker-judge=drained \(#2324\)\)/,
    `main must hand the router the drain; got ${ran.stderr}`);
  assert.equal(ran.status, 1);
  assert.equal(written, "", "the row stays offered");
});
