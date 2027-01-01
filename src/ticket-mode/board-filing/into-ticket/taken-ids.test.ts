/**
 * HEY-674: the filing pass and a call that takes findings never both file one
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { finding, findingsBoard } from "./findings-board.test.support.ts";
import type { During } from "./into-ticket.test.types.ts";
import { didTake, noteWritten, passReadsMarks, release } from "./taken-ids.ts";

/** A board whose pass would file its one held finding, and `during`, run once while the first ticket is being filed. */
function racing(during: During) {
  const board = findingsBoard({ dailyCap: 10 });
  const [id] = board.found("A11-9", finding("a timer never fires"));
  const { createTicket } = board.dependencies.source as Required<typeof board.dependencies.source>;
  let filings = 0;
  board.dependencies.source.createTicket = async (...given) => {
    filings += 1;
    if (filings === 1) await during(board, id);
    return createTicket(...given);
  };
  return { board, id };
}

test("HEY-674: a pass that runs while a call files a finding leaves it held, and one ticket is filed", async () => {
  const { board, id } = racing(async (during) => { await during.pass(); });
  const [status, answer] = await board.file({ findings: [id] });
  await board.pass();
  assert.equal(status, 200, String(answer.error));
  assert.equal(board.ticketsFiled(), 1);
});

test("HEY-674: a call for a finding the pass is filing is refused, and one ticket is filed", async () => {
  let refused: [number, Record<string, unknown>] | null = null;
  const { board } = racing(async (during, id) => { refused = await during.file({ findings: [id] }); });
  await board.pass();
  assert.equal((refused as unknown as [number, unknown])[0], 409);
  assert.equal(board.ticketsFiled(), 1);
});

test("HEY-674: a written id stays taken until a pass reads the marks, and a taken one takes none of a list", () => {
  assert.equal(didTake("/board", ["one"], "call"), true);
  assert.equal(didTake("/board", ["two", "one"], "pass"), false);
  assert.equal(didTake("/board", ["two"], "pass"), true, "the refused take took nothing");
  assert.equal(didTake("/other-board", ["one"], "call"), true);
  noteWritten("/board", ["one"]);
  assert.equal(didTake("/board", ["one"], "call"), false);
  passReadsMarks("/board");
  assert.equal(didTake("/board", ["one"], "call"), true);
  assert.equal(didTake("/board", ["two"], "call"), false, "a pass's own take is not a written mark");
  release("/board", ["two"]);
  assert.equal(didTake("/board", ["two"], "call"), true);
});
