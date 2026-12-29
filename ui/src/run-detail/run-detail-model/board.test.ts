import { RUN_STATUSES } from "../../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { queueFor, runFor } from "../../../test/run-detail/run-detail-runs.ts";
import type { State } from "../../../test/run-detail/run-detail-stand.ts";
import type { RunBoard } from "../run-detail-model.types.ts";
import { boardOf, boardOfStatus } from "./board.ts";

describe("which board a run is drawn as", () => {
  it("maps every status of RUN_STATUSES to a board, so a status added later fails until it is mapped", () => {
    for (const { status } of RUN_STATUSES) {
      expect(boardOfStatus(status, "running"), status).toBeTruthy();
      expect(boardOfStatus(status, "finished"), status).toBeTruthy();
    }
  });

  it.each<[string, RunBoard]>([
    ["working", "running"], ["talking", "running"], ["planning", "running"], ["reviewing", "running"], ["publishing", "publishing"], ["published", "published"], ["ready-to-merge", "ready"],
    ["checked", "done"], ["completed", "done"], ["queued", "queued"], ["blocked", "blocked"], ["awaiting-review", "awaiting"], ["not-merging", "awaiting"], ["failed", "failed"], ["cancelled", "cancelled"],
  ])("draws %s as the %s board", (status, board) => {
    expect(boardOfStatus(status as never, "running")).toBe(board);
    expect(boardOfStatus(status as never, "finished")).toBe(board);
  });

  it("draws Needs you as the Needs board while the run is live and as Handed back once it has finished", () => {
    expect(boardOfStatus("needs-you", "running")).toBe("needs");
    expect(boardOfStatus("needs-you", "starting")).toBe("needs");
    expect(boardOfStatus("needs-you", "finished")).toBe("handback");
  });

  it.each<[State, RunBoard]>([
    ["running", "running"], ["queued", "queued"], ["blocked", "blocked"], ["needs", "needs"], ["handback", "handback"], ["awaiting", "awaiting"], ["ready", "ready"], ["done", "done"], ["failed", "failed"], ["cancelled", "cancelled"],
  ])("gives the stand's %s run the %s board", (state, board) => {
    expect(boardOf(runFor(state), queueFor(state))).toBe(board);
  });
});
