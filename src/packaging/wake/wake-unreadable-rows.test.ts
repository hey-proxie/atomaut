import { afterEach, test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SETTLE_TEST_CLOCK_ENV } from "../../ticket-mode/seat-prompt/context-reset.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { ROW_ORDER, WAKE_ENTRY } from "./stand-ins-fixture.ts";
import { pathToFileURL } from "node:url";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main } from "../../wake.ts";
import assert from "node:assert/strict";

afterEach(() => forgetActivation());

/** A cycle line that FAILED: the drain lifts itself on it (#2324), so a tick given this offers a standing engineer. */
const FAILED_CYCLE = `${JSON.stringify({ role: "worker-4", row: 2131, at: 1, clean: false, why: "fixture" })}\n`;

function readLedgerOrEmpty(ledger: string): string {
  try {
    return readFileSync(ledger, "utf8");
  } catch {
    return "";
  }
}

const idleJudgePrograms: StandIn = ({ file, args }) => {
  if (file === "gh") return { status: 1 };
  return file === "herdr" ? { stdout: args.join(" ").endsWith("workspace list") ? IDLE_JUDGE : "" } : undefined;
};

test("#2226 (4): THE TICK with a `gh` that cannot answer still offers the order", async () => {
  const directory = temporaryDirectory("wake-pool-");
  const ledger = join(directory, "wake-ledger");
  writeFileSync(sparePathsFrom(ledger).cycles, FAILED_CYCLE);
  const order = `${JSON.stringify({ ...ROW_ORDER, session: "engineers" })}\n`;
  const environment = { ATOMAUT_HOST: hostFileWithoutStateDirectory(), HOME: directory, [SETTLE_TEST_CLOCK_ENV]: "0" };
  const ran = await answeringPrograms(idleJudgePrograms, () => inProcess(asProgram(pathToFileURL(WAKE_ENTRY), [`--ledger=${ledger}`, "--roster=worker-judge"], () => main(() => order)), environment));
  const written = readLedgerOrEmpty(ledger);
  assert.match(ran.stderr, /could not read the rows "worker-judge" holds/);
  assert.match(ran.stdout, /WOKE worker-judge <- engineers\/ready-row-unclaimed\/2131/,
    "fail OPEN: an API outage must not stop the engineers being woken");
  assert.match(written, /^\d+\tengineers\/ready-row-unclaimed\/2131\tworker-judge\n$/,
    "and the ledger line NAMES THE RECIPIENT, which the causeKey alone never could");
});

const IDLE_JUDGE = '{"result":{"workspaces":[{"label":"worker-judge","agent_status":"idle"}]}}';
