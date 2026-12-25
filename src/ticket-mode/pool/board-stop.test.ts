// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the mark and the log are this process's own
import { test } from "node:test";
import assert from "node:assert/strict";
import { duringBoardStop, isBoardStopping, markBoardStopping, stopLine, takingStopBack, untilStop } from "./board-stop.ts";
import { log } from "./pool-state.ts";
import { sayingOnStderr } from "../server/board-fixture.ts";

test("HEY-410: a loop over untilStop takes no further item once the board is stopping", async () => {
  const taken: number[] = [];
  await takingStopBack(() => {
    for (const item of untilStop([1, 2, 3])) {
      taken.push(item);
      markBoardStopping();
    }
  });
  assert.deepEqual(taken, [1]);
  assert.deepEqual([...untilStop([1, 2])], [1, 2], "a running board goes over every item");
});

test("HEY-410: while the board stops, every line ends level=info, whatever level it stated, and is unchanged while it runs", async () => {
  assert.equal(stopLine("a read failed"), "a read failed");
  assert.equal(stopLine("a read failed level=error"), "a read failed level=error");
  await duringBoardStop(() => {
    assert.equal(stopLine("a read failed"), "a read failed level=info");
    assert.equal(stopLine("a read failed error=run-crashed"), "a read failed error=run-crashed level=info");
    for (const stated of ["error", "warn", "warning", "info"]) assert.equal(stopLine(`a read failed level=${stated}`), "a read failed level=info");
  });
  assert.equal(isBoardStopping(), false);
});

test("HEY-410: the board's log says a line of a stopping board is info", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    await duringBoardStop(() => log("a read failed"));
    log("a read failed");
  });
  assert.deepEqual(written, ["ticket:serve: a read failed level=info\n", "ticket:serve: a read failed\n"]);
});
