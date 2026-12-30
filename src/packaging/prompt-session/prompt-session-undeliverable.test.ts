/** An order to a seat that cannot take it now, when nothing on the host would deliver it later: it is refused, never queued. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { EXIT } from "../../prompt-session/exit-codes.ts";
import { queueOrLose } from "../../prompt-session/queue-order.ts";
import type { QuietRun, RunBody, StderrCapture } from "../index.types.ts";
import type { RefusedOrder } from "./prompt-session.types.ts";

const agents = [{ label: "reviewer-2", status: "working" }, { label: "ceo", status: "working" }, { label: "worker-judge", status: "blocked" }];

/**
 * The refusal names the seat, says the order was not sent and when to send it again, and gives the text back.
 * @param label the busy seat
 */
function assertToldToSendAgain(label: string): void {
  const said = refusedFor(label);
  assert.ok(said.startsWith(`NOT PROMPTED, AND NOT QUEUED: "${label}" is working. THIS ORDER WAS NOT SENT.`), said);
  assert.ok(said.includes(`run it again when "${label}" is between tasks`), said);
  assert.ok(said.endsWith("\nDraft #1963 is ready.\n"), "and the text comes back, because it may have come on stdin");
}

/**
 * What the sender of a refused order is told, once its exit code and the absence of a queue file are checked.
 * @param label the seat the order is for
 * @param order the parts of the order that differ from a plain one
 */
function refusedFor(label: string, order: RefusedOrder = {}): string {
  const path = join(temporaryDirectory("prompt-session-undeliverable-"), "q");
  const { value, err } = saidBy(() => queueOrLose({ sender: "worker-5", label, text: "Draft #1963 is ready.", why: `"${label}" is working`, agents, path, ...order }));
  assert.equal(value, EXIT.REFUSED, label);
  assert.equal(existsSync(path), false, `${label}: nothing is queued, since nothing would deliver it`);
  return err;
}

/**
 * The value of `body`, and what it wrote on stderr.
 * @param body the code to run while stderr is captured
 */
function saidBy<T>(body: RunBody<T>): QuietRun<T> {
  const captured = captureStderr();
  try {
    return { value: body(), err: captured.text() };
  } finally {
    captured.restore();
  }
}

/** Collects what is written on stderr until `restore` is called. */
function captureStderr(): StderrCapture {
  const { write } = process.stderr;
  let said = "";
  process.stderr.write = ((chunk: string) => { said += chunk; return true; }) as never;
  return { text: () => said, restore: () => { process.stderr.write = write; } };
}

test("an order to a busy seat the chat listener does not serve is REFUSED and not queued, and the author is told to send it again", () => {
  for (const label of ["reviewer-2", "ceo", "worker-judge"]) assertToldToSendAgain(label);
});

test("a declared decision is refused the same way, and so is an order whose seat could not be looked up: neither has anything to deliver it", () => {
  assert.match(refusedFor("reviewer-2", { stance: "decision" }), /THIS ORDER WAS NOT SENT/);
  assert.match(refusedFor("ceo", { agents: { unreadable: "could not ask herdr" }, why: "could not ask herdr" }), /NOT QUEUED: could not ask herdr\. THIS ORDER WAS NOT SENT/);
});
