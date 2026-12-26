import type { AsyncRowsRun } from "../../contracts/code-host-rows-facts.types.ts";
import { substituteCodeHost } from "../../active.ts";
import { createFakeCodeHost } from "../code-host.ts";
import type { MessagingSeed } from "./messaging-world.types.ts";
import { watchedRows } from "../watched-rows.test.support.ts";

export { forgetActivation } from "../../active.ts";
export { fakeRow, type FakeRowsWorld } from "../code-host-rows.ts";
export { fakeRowPull } from "./code-host-messaging.ts";

/**
 * Makes the fake code host with its tracker pointed at `repository`, seeded, and its rows watched, then puts it where core finds it. A test calls `forgetActivation()` after each case.
 * @param repository the repository the fake tracker points at
 * @param seed seeds the fake's world before the rows are watched
 */
export function messagingHost(repository: string, seed: MessagingSeed = () => undefined) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = repository;
  seed(host.rowsWorld);
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world: host.rowsWorld, calls: watched.calls };
}

/**
 * The `gh` a test hands a caller that wants one. The fake's operations ignore it, so it fails the case if anything runs it.
 * @param argv the words of the `gh` command that was run
 */
export const noGh: AsyncRowsRun = async (argv) => {
  throw new Error(`gh was run: ${argv.join(" ")}`);
};
