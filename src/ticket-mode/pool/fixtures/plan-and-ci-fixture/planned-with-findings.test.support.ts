/** A planning run whose blocker's merged pull request left findings for its plan. */

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Blocker } from "../../../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../../../plugins/fakes/code-host.ts";
import { pauseQueue } from "../../../queue/queue-transitions.ts";
import { herdrName, ticketDirectory } from "../../pool.ts";
import { blocks, settled, setup } from "../run-setup-fixture.test.support.ts";
import type { World } from "../run-setup-fixture.types.ts";
import { PLANNER } from "../run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "../tracker-and-writer-fixture.test.support.ts";
import { followed, PLAN_BODY, PLAN_NAME } from "./followed-tracker.test.support.ts";

export const ANNOUNCEMENT_PULL = "https://github.com/a11ign/announcement-emulator/pull/3";
export const FINDINGS = { title: "feat: scripted replay", number: 3, body: "## What it found\n\nCookie dialogs drop pages.", sections: [{ file: "docs/announcement-emulator-spike.md", heading: "### Scripted replay", text: "Handle the cookie dialog before the replay." }] };

/**
 * A planning run of NBF-1 given the findings of a merged pull request, started and paused, whose plan is `PLAN_BODY` with `section` before its Paths.
 * @param section the section of the plan that names the findings
 * @param blockers the blockers the ticket has, or the merged pull request by default
 */
export async function plannedWithFindings(section: string, blockers?: Blocker[]) {
  const { world, gh } = blockedByMerged(["NBF-1"]);
  if (blockers !== undefined) world.blocked.set("NBF-1", blockers);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh });
  await made.pool.refreshTracker();
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  const directory = ticketDirectory(made.settings, "NBF-1");
  const plan = writePlannedFindings(directory, section);
  return { made, world, dir: directory, plan, end: plannedEnd(made, directory) };
}

function writePlannedFindings(directory: string, section: string) {
  const plan = join(directory, "plan", PLAN_NAME("NBF-1"));
  writeFileSync(plan, PLAN_BODY.replace("## Paths", () => `${section}## Paths`));
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  return plan;
}

function plannedEnd(made: ReturnType<typeof setup>, directory: string) {
  return async () => {
    await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
    await settled();
  };
}

/**
 * The tracker of a ticket whose blocker A11-165 is done, with the pull request it merged, and a code host that holds that pull request's findings.
 * @param keys the tickets blocked by the merged pull request
 * @param blockerPulls the state of each blocker's pull request, merged by default
 */
export function blockedByMerged(keys: string[], blockerPulls?: Record<string, "open" | "merged">) {
  const world = followed(keys);
  for (const key of keys) world.blocked.set(key, [blocks("A11-165", "completed", { status: "Done", pulls: blockerPulls ?? { [ANNOUNCEMENT_PULL]: "merged" } })]);
  const host = createFakeCodeHost();
  host.seedPull("a11ign/announcement-emulator", 3, { state: "merged", findings: FINDINGS });
  return { world, gh: { run: () => "", calls: [], codeHost: host, host } as World };
}
export const NAMES_PULL = `## What the blockers found\n\n- ${ANNOUNCEMENT_PULL}: cookie dialogs drop pages, so the replay clears them first.\n\n`;
