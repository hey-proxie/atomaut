// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every child runs `ticket:serve` against a fake herdr on PATH and a key file; nothing reaches GitHub, Linear or the real herdr
/** The reviewer gate on ticket-only and primary hosts, as fresh processes: what loads it, and what a host that cannot have it is told. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { AsyncWork } from "./secret-route.types.ts";
import { GATE_FILES, gateLoads, hostFile, loadRecorder, PORT_URL, primaryHost, runModule, runServe, runWithPrimaryHost, STACK } from "./serve-ticket-only-host.test.support.ts";

test("ticket:serve with tickets.reviewer set on a host file with only clones and tickets either starts or exits 2 naming the missing field, never a stack from import", async () => {
  const root = temporaryDirectory("serve-reviewer-no-primary-");
  const host = await hostFile(root, {}, { reviewer: "atomic", drafts: false });
  const outcome = await runServe(host, root);
  assert.doesNotMatch(outcome.stderr, STACK);
  if (outcome.code === 2) {
    assert.match(outcome.stderr, /project\.json/);
  } else {
    assert.equal(outcome.started, true, outcome.stderr);
    assert.match(outcome.stderr, /tickets\.reviewer is set, but no reviewer starts: .*project\.json/);
  }
});

/**
 * Runs `run` while this process's environment names a ticket, as a ticket worker's shell does, and then puts it back. A child handed that variable reads
 * another refusal ({@link outsideATicketRun}), so a test run this way fails on every machine, CI included, if its child is handed it.
 * @param run the test's steps, run while the variable is set
 */
async function inATicketRunsShell<T>(run: AsyncWork<T>): Promise<T> {
  const before = process.env[TICKET_ENV.key];
  try {
    process.env[TICKET_ENV.key] = "A11-1";
    return await run();
  } finally {
    restoreTicketKey(before);
  }
}

function restoreTicketKey(before: string | undefined): void {
  if (before === undefined) delete process.env[TICKET_ENV.key];
  else process.env[TICKET_ENV.key] = before;
}

test("loading the gate on a ticket-only host keeps its refusal: reviewerRefusal names the project declaration it cannot read, and nothing throws", async () => {
  const root = temporaryDirectory("serve-import-no-primary-");
  const host = await hostFile(root, {}, { reviewer: "atomic", drafts: false });
  // eslint-disable-next-line unicorn/prefer-string-raw -- the code is JavaScript source, whose "\n" escape must reach node as an escape, not as a backslash
  const outcome = await inATicketRunsShell(() => runModule({ code: `const port = await import(${PORT_URL}); await port.loadReviewerGate(); process.stdout.write("refusal: " + port.reviewerRefusal() + "\\n");`, root, host }));
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.match(outcome.stdout, /^refusal: .*project\.json/m);
  assert.doesNotMatch(outcome.stderr, /ProjectDeclarationRefusal/);
});

test("importing reviewer-port.ts loads none of the gate's modules, even on a host with primary", async () => {
  const { outcome, recorder } = await runWithPrimaryHost("serve-import-loads-", `await import(${PORT_URL});`);
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.deepEqual(gateLoads(recorder.loads), [], "no gate module is loaded at import");
});

test("loading the gate loads all of its modules, which is what a machine that starts reviewers does before its pool is made", async () => {
  const { outcome, recorder } = await runWithPrimaryHost("serve-gate-loads-", `const port = await import(${PORT_URL}); await port.loadReviewerGate();`);
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.deepEqual(gateLoads(recorder.loads), [...GATE_FILES].toSorted(compareCodeUnits), "every gate module is loaded once the gate is asked for");
});

test("ticket:serve with tickets.reviewer on and drafts off loads the gate's modules before it starts", async () => {
  const root = temporaryDirectory("serve-reviewer-loads-");
  const host = await hostFile(root, primaryHost(root), { reviewer: "atomic", drafts: false });
  const recorder = loadRecorder(root);
  const outcome = await runServe(host, root, { preload: recorder.preload });
  assert.equal(outcome.started, true, outcome.stderr);
  assert.deepEqual(gateLoads(recorder.loads), [...GATE_FILES].toSorted(compareCodeUnits), "an instance that starts reviewers loads the gate");
});
