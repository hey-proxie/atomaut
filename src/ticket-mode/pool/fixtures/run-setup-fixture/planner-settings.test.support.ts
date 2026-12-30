/** The ticket settings of planning and batch runs, and the plan folder a batch's planner writes. */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PLANNER = { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } };

export const BATCH_PLANNER = { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "Run the planner with: unattended: plan {keys} into {dir}", state: "Planned" } };
/** The batch `setup` queues its tickets in: `enqueue`'s first batch at the time 0. */
export const BATCH = "b0-0";
/**
 * Write a file, making its folder.
 * @param path the file to write
 * @param text what the file holds
 */
export const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

export const ORDERED = (plan: string) => {
  put(join(plan, "NBF-1", "NBF-1-0001-plan-a.md"), "# A\n");
  put(join(plan, "NBF-2", "NBF-2-0001-plan-b.md"), "# B\n");
  put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-platform-libs", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"] } }));
};
