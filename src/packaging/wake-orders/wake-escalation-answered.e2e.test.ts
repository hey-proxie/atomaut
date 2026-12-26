// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH; nothing reaches the real one
/**
 * The `wake` entry as a process over a real ledger: an escalation is remembered from one run to the next. The other cases are `wake-escalation-answered.test.ts`'s, in process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ESCALATED } from "../../wake/seat-reset.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import type { DirectoryBody } from "../../claims/idle-claimant-stopped.types.ts";

const WAKE_ENTRY = fileURLToPath(new URL("../../commands/wake-cli.ts", import.meta.url));
const STUB_MODE = 0o755;
const MINUTE = 60_000;
const DELIVERY_GAP = 20 * MINUTE;
const ESCALATION_LABEL_EDIT = "issue edit 2451 --add-label answer:ceo";
/** The date is days before the tick, so the deliveries are past every TTL. */
const LONG_AGO = Date.UTC(2026, 8, 22, 0, 0, 0);
const KEY = "worker-5/blocker-cleared/row-2451/2340";
const order = () => JSON.stringify({ session: "worker-5", cause: "blocker-cleared", causeKey: KEY,
  prompt: "the blocker on this row cleared" });
/**
 * Six deliveries twenty minutes apart: the cap, reached the way the org reaches it.
 * @param key the cause key the deliveries are for
 * @param from when the first delivery was made, in milliseconds
 */
const sixDeliveries = (key: string, from = LONG_AGO) =>
  Array.from({ length: MAX_DELIVERIES }, (_, i) => `${from + i * DELIVERY_GAP}\t${key}\tworker-5\n`).join("");

/**
 * One tick of the real entry over `ledger`, and every `gh` argument line it issued.
 * The entry runs with PATH stubs over a real ledger file, because a test that handed `escalateStuck` its memory would pass with the writer deleted.
 * Removing the label leaves the state the gate saw before it escalated, so the ledger mark is the only record that it did.
 * @param directory the temporary folder holding the ledger and the `gh` and `herdr` stubs
 * @param orders the order lines piped into the entry
 */
function tick(directory: string, orders: string[]) {
  const ghLog = join(directory, "gh-calls");
  writeFileSync(ghLog, "");
  writeFileSync(join(directory, "herdr"), `#!/bin/sh\nprintf '%s' '{"result":{"workspaces":[]}}'\n`);
  writeFileSync(join(directory, "gh"), `#!/bin/sh\necho "$*" >> '${ghLog}'\n`);
  for (const name of ["herdr", "gh"]) chmodSync(join(directory, name), STUB_MODE);
  const ran = spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(directory, "wake-ledger")}`], {
    input: `${orders.join("\n")}\n`, encoding: "utf8",
    env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}` } });
  const labels = readFileSync(ghLog, "utf8").split("\n").filter((line) => line.includes("--add-label"));
  return { ran, labels, ledger: readFileSync(join(directory, "wake-ledger"), "utf8") };
}

function withLedger<T>(seed: string, body: DirectoryBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "wake-escalation-"));
  try {
    writeFileSync(join(directory, "wake-ledger"), seed);
    return body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("#2462 THE NEGATIVE: a key escalated on tick 1 and unchanged on tick 2 is NOT labelled again", () => {
  withLedger(sixDeliveries(KEY), (directory) => {
    const first = tick(directory, [order()]);
    assert.deepEqual(first.labels, [ESCALATION_LABEL_EDIT], first.ran.stderr);
    assert.match(first.ledger, new RegExp(String.raw`\t${ESCALATED}\t${KEY.replaceAll("/", String.raw`\/`)}\n`),
      "the escalation is written down where the next tick reads it");
    const second = tick(directory, [order()]);
    assert.deepEqual(second.labels, [], `the removal was an answer, and the gate re-labelled: ${second.ran.stderr}`);
    assert.match(second.ran.stderr, /ALREADY ESCALATED #2451/, "the skip is said, not silent");
    const third = tick(directory, [order()]);
    assert.deepEqual(third.labels, [], "and it stays off tick after tick, not merely once");
  });
});
