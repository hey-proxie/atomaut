// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a fixture for tests that file a whole row on the fake code host; it spawns nothing and reaches nothing
import { fakeRow, type FakeRowsWorld } from "../../plugins/fakes/code-host-rows.ts";

/** The trackers a filing may land in: the tracker a filing lands in is the one its Region names, and the project the tests run against declares these two. */
const TRACKERS = ["a11ign/a11ign", "a11ign/agent-org"];

/**
 * A `run` for a filing on the fake code host: every operation the filing asks acts on the host's world, so no program is ever run.
 * @param _command the program the filing names, which is never run
 * @param commandArguments the arguments the filing passes to it
 */
export const noProgram = (_command: string, commandArguments: string[]): string => { throw new Error(`the fake code host answers; no program is run (${commandArguments.join(" ")})`); };

/**
 * Row #900, the one `spawnGh` answers, reads back from `world` as `body` and carries the milestone `CI reset`, which exists in every tracker a filing may land in.
 * It is seeded once, instead of answering GitHub's text for each command a filing runs.
 * @param world the fake code host's world the filing runs on
 * @param body the body the filed row reads back with
 */
export function seedFiledRow(world: FakeRowsWorld, body: string): void {
  const filed = fakeRow(world, 900, { body });
  world.rows.set(900, filed);
  for (const repository of TRACKERS) seedTracker(world, repository, filed);
}

function seedTracker(world: FakeRowsWorld, repository: string, filed: ReturnType<typeof fakeRow>): void {
  world.filing.milestones.set(repository, [{ title: "CI reset", description: null }]);
  world.filing.rowMilestones.set(`${repository}#900`, "CI reset");
  world.foreignRows.set(`${repository}#900`, filed);
}
